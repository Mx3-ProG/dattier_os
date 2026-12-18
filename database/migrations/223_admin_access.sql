-- Administrative access is independent of payment records.
CREATE TABLE IF NOT EXISTS app.closed_sites (
 restaurant_id text PRIMARY KEY REFERENCES public.restaurants(id) ON DELETE CASCADE
);
REVOKE ALL ON app.closed_sites FROM PUBLIC,atacuisine_app;

CREATE OR REPLACE FUNCTION app.admin_site_access(rid text, opened boolean) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor text := app.require_platform_admin(); oid text;
BEGIN
 SELECT organization_id INTO STRICT oid FROM restaurants WHERE id=rid FOR UPDATE;
 IF opened THEN DELETE FROM app.closed_sites WHERE restaurant_id=rid;
 ELSE
   IF EXISTS(SELECT 1 FROM organization_memberships m JOIN platform_admins a ON a.profile_id=m.profile_id
             WHERE m.organization_id=oid AND m.role='OWNER') THEN RAISE EXCEPTION 'Établissement protégé.'; END IF;
   INSERT INTO app.closed_sites VALUES(rid) ON CONFLICT DO NOTHING;
 END IF;
 INSERT INTO admin_grant_journal(actor,organization_id,restaurant_id,action,target)
 VALUES(actor,oid,rid,CASE WHEN opened THEN 'site_open' ELSE 'site_closed' END,rid);
END $$;

CREATE OR REPLACE FUNCTION app.admin_disconnect(pid text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor text := app.require_platform_admin();
BEGIN
 IF EXISTS(SELECT 1 FROM platform_admins WHERE profile_id=pid) THEN RAISE EXCEPTION 'Compte protégé.'; END IF;
 DELETE FROM sessions WHERE profile_id=pid;
 INSERT INTO admin_grant_journal(actor,action,target) VALUES(actor,'disconnect',pid);
END $$;

CREATE OR REPLACE FUNCTION app.admin_access_days(oid text, days integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor text := app.require_platform_admin(); deadline timestamptz;
BEGIN
 IF days IS NULL OR days NOT BETWEEN 0 AND 36500 THEN RAISE EXCEPTION 'Durée invalide.'; END IF;
 deadline := now()+days*interval '24 hours';
 UPDATE app.organization_plans p SET admin_plan=0, cancelled_at=NULL,
   trial_started_at=least(coalesce(p.trial_started_at,now()),now()-interval '1 second'),trial_ends_at=deadline
 WHERE p.organization_id=oid AND p.plan=0 AND coalesce(p.bonus_plan,0)=0
 AND EXISTS(SELECT 1 FROM organizations WHERE id=oid AND status='active')
 AND NOT EXISTS(SELECT 1 FROM app.plan_subscriptions s WHERE s.organization_id=oid
    AND (s.status IN ('active','trialing','past_due') OR (s.status='pending' AND (days>0 OR p.trial_ends_at>now()))));
 IF NOT FOUND THEN RAISE EXCEPTION 'Vérifiez le statut, les bonus et les abonnements en cours.'; END IF;
 DELETE FROM app.access_notices WHERE organization_id=oid;
 INSERT INTO admin_grant_journal(actor,organization_id,action,target)
 VALUES(actor,oid,CASE WHEN days=0 THEN 'request_payment' ELSE 'access_until' END,deadline::text);
END $$;

CREATE TABLE IF NOT EXISTS app.access_notices (
 organization_id text REFERENCES public.organizations(id) ON DELETE CASCADE,
 profile_id text REFERENCES public.profiles(id) ON DELETE CASCADE,
 shown_at timestamptz NOT NULL, PRIMARY KEY(organization_id,profile_id)
);
REVOKE ALL ON app.access_notices FROM PUBLIC,atacuisine_app;
CREATE OR REPLACE FUNCTION app.has_restaurant(rid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
SELECT EXISTS(
  SELECT 1 FROM restaurants r JOIN organizations o ON o.id=r.organization_id
  WHERE r.id=rid AND r.archived_at IS NULL AND o.status='active' AND NOT EXISTS(SELECT 1 FROM app.closed_sites c WHERE c.restaurant_id=r.id)
  AND (
    (current_setting('app.public',true)='true' AND current_setting('app.restaurant_id',true)=rid)
    OR (coalesce(app.current_organization_plan(r.organization_id),0)>=39 AND (
    EXISTS(SELECT 1 FROM memberships m JOIN profiles p ON p.id=m.profile_id WHERE m.restaurant_id=rid AND m.profile_id=app.user_id() AND p.status='active')
    OR app.org_admin(r.organization_id)
    OR EXISTS(SELECT 1 FROM support_grants g JOIN platform_admins a ON a.profile_id=g.profile_id JOIN profiles p ON p.id=a.profile_id WHERE g.profile_id=app.user_id() AND p.status='active' AND g.restaurant_id=rid AND g.expires_at>now() AND g.revoked_at IS NULL)
    ))
    OR app.is_platform_admin(app.user_id())
  )
) $$;
CREATE OR REPLACE FUNCTION app.claim_billing_reminder() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE oid text; claimed text;
BEGIN
  SELECT p.organization_id INTO oid FROM app.organization_plans p
  JOIN organization_memberships m ON m.organization_id=p.organization_id
  JOIN profiles u ON u.id=m.profile_id
  WHERE m.profile_id=app.user_id() AND m.role='OWNER' AND u.status='active'
    AND p.admin_plan=0 AND EXISTS(SELECT 1 FROM organizations WHERE id=p.organization_id AND status='active')
    AND NOT EXISTS(SELECT 1 FROM app.access_notices n WHERE n.organization_id=p.organization_id
      AND n.profile_id=m.profile_id AND n.shown_at>now()-interval '10 hours')
    AND p.plan=0 AND coalesce(p.bonus_plan,0)=0 AND p.trial_ends_at<=now()
    AND NOT EXISTS(SELECT 1 FROM app.plan_subscriptions s WHERE s.organization_id=p.organization_id
      AND s.status IN ('active','trialing','past_due'))
  ORDER BY p.trial_ends_at LIMIT 1;
  IF oid IS NULL THEN RETURN NULL; END IF;
  INSERT INTO app.access_notices(organization_id,profile_id,shown_at) VALUES(oid,app.user_id(),now())
    ON CONFLICT(organization_id,profile_id) DO UPDATE SET shown_at=excluded.shown_at
    WHERE app.access_notices.shown_at<=now()-interval '10 hours'
    RETURNING profile_id INTO claimed;
  RETURN CASE WHEN claimed IS NOT NULL THEN oid END;
END $$;
CREATE OR REPLACE FUNCTION app.admin_directory() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  PERFORM app.require_platform_admin();
  RETURN jsonb_build_object(
    'accounts', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',p.id,'name',p.name,'email',p.email,'status',p.status,
        'sessions',(SELECT count(*) FROM sessions s WHERE s.profile_id=p.id AND s.expires_at>now()),
        'platformAdmin',EXISTS(SELECT 1 FROM platform_admins a WHERE a.profile_id=p.id),
        'organizations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.organization_id,'role',m.role))
          FROM organization_memberships m WHERE m.profile_id=p.id),'[]'::jsonb),
        'restaurants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.restaurant_id,'role',m.role))
          FROM memberships m WHERE m.profile_id=p.id),'[]'::jsonb)
      ) ORDER BY p.name) FROM profiles p),'[]'::jsonb),
    'organizations', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',o.id,'name',o.name,'status',o.status,'createdAt',o.created_at,'createdBy',o.created_by,
        'plan',coalesce(app.current_organization_plan(o.id),0),
        'paidPlan',coalesce(op.plan,0),'offeredPlan',coalesce(op.admin_plan,0),
        'trialEndsAt',op.trial_ends_at,
        'restaurants',coalesce((SELECT jsonb_agg(jsonb_build_object(
            'id',r.id,'name',r.name,'closed',EXISTS(SELECT 1 FROM app.closed_sites c WHERE c.restaurant_id=r.id),'industry',r.industry,'trade',r.trade,
            'members',(SELECT count(*) FROM memberships m WHERE m.restaurant_id=r.id),
            'installed',coalesce((SELECT jsonb_agg(i.addon_id) FROM addon_installations i
              WHERE i.restaurant_id=r.id AND i.installed),'[]'::jsonb),
            'grants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.addon_id,'source',g.source))
              FROM addon_legacy_grants g WHERE g.restaurant_id=r.id),'[]'::jsonb),
            'licenses',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.product_id,'source',l.source,'status',l.status))
              FROM addon_licenses l WHERE l.restaurant_id=r.id),'[]'::jsonb),
            'subscriptions',coalesce((SELECT jsonb_agg(s.addon) FROM addon_subscriptions s
              WHERE s.restaurant_id=r.id AND s.status='active' AND s.valid_until>now()),'[]'::jsonb)
          ) ORDER BY r.name) FROM restaurants r WHERE r.organization_id=o.id AND r.archived_at IS NULL),'[]'::jsonb)
      ) ORDER BY o.created_at) FROM organizations o LEFT JOIN app.organization_plans op ON op.organization_id=o.id),'[]'::jsonb),
    'products', coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',kind) ORDER BY position,name)
      FROM addon_products),'[]'::jsonb),
    'journal', coalesce((SELECT jsonb_agg(j ORDER BY j.created_at DESC) FROM (
      SELECT j.created_at,j.action,j.target,j.organization_id,j.restaurant_id,p.name AS actor_name
      FROM admin_grant_journal j LEFT JOIN profiles p ON p.id=j.actor
      ORDER BY j.created_at DESC LIMIT 50) j),'[]'::jsonb)
  );
END $$;
REVOKE ALL ON FUNCTION app.admin_access_days(text,integer),app.admin_disconnect(text),app.admin_site_access(text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_access_days(text,integer),app.admin_disconnect(text),app.admin_site_access(text,boolean) TO atacuisine_app;


CREATE OR REPLACE FUNCTION app.studio_offered(oid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM app.organization_plans WHERE organization_id=oid AND admin_plan=39 AND app.org_member(oid))
$$;
REVOKE ALL ON FUNCTION app.studio_offered(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.studio_offered(text) TO atacuisine_app;
CREATE OR REPLACE FUNCTION app.restaurant_plan(rid text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT app.current_organization_plan(r.organization_id)
  FROM restaurants r JOIN organizations o ON o.id=r.organization_id
  WHERE r.id=rid AND r.archived_at IS NULL AND o.status='active'
    AND NOT EXISTS(SELECT 1 FROM app.closed_sites c WHERE c.restaurant_id=r.id)
    AND (app.has_restaurant(rid) OR (session_user=current_user AND current_setting('role')='none'))
$$;

CREATE OR REPLACE FUNCTION app.admin_set_profile_status(pid text, next_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor text := app.require_platform_admin();
BEGIN
  IF next_status NOT IN ('active','suspended') THEN RAISE EXCEPTION 'Statut inconnu.'; END IF;
  IF pid=actor OR EXISTS (SELECT 1 FROM platform_admins WHERE profile_id=pid) THEN
    RAISE EXCEPTION 'Impossible de modifier le statut d''un compte Super Admin protégé.';
  END IF;
  UPDATE profiles SET status=next_status WHERE id=pid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Compte introuvable.'; END IF;
  IF next_status='suspended' THEN DELETE FROM sessions WHERE profile_id=pid; END IF;
  INSERT INTO admin_grant_journal(actor,action,target) VALUES(actor,'profile_'||next_status,pid);
END $$;

INSERT INTO schema_versions(version) VALUES(223) ON CONFLICT DO NOTHING;
