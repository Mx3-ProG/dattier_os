import test from "node:test";
import assert from "node:assert/strict";
import {subscriptionTrial,validateCapacity} from "../src/features/platform/billing-rules";
test("Stripe preserves the original trial deadline and never restarts an expired trial",()=>{
  const now=Date.parse("2026-11-30T12:00:00Z");
  const first={stripe_subscription:null,status:"pending",paid_plan:0,trial_ends_at:"2026-12-30T12:00:00Z"};
  assert.equal(subscriptionTrial(first,now).trial_end,Date.parse(first.trial_ends_at)/1000);
  for(const patch of [{stripe_subscription:"sub_old"},{status:"canceled"},{paid_plan:39},{trial_ends_at:null},{trial_ends_at:"2020-01-01"}])
    assert.deepEqual(subscriptionTrial({...first,...patch},now),{});
  assert.throws(()=>subscriptionTrial({...first,trial_ends_at:"2026-12-01T12:00:00Z"},now),/encore gratuit/);
});
test("extra establishments cannot reduce capacity or accept unbounded quantities",()=>{
  for(const n of [0,1,2,2.5,101,NaN])assert.throws(()=>validateCapacity(2,n));
  assert.equal(validateCapacity(2,3),3);
});
