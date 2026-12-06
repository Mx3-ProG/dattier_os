/** Entrée publique du domaine ; les routes ne dépendent pas de son implémentation. */
export { homePerform, homeState, homeSlots } from "./service";
export { homePortal, portalAction } from "./portal";

export { homeCatalog, homeQuote, homeBook, customerSlots } from "./booking";
export { homeOperations, homeOperationsState } from "./operations";
export {
  homeCheckout,
  homeRefund,
  queueHomePayment,
  settleHomePayment,
} from "./payments";
export type { HomePaymentEvent } from "./payments";
export { deliverHomeNotification } from "./notifications";
export type { HomeCatalog } from "./booking";

export {
  homeCalendar,
  homeInvoice,
  homeExport,
  homeDataExport,
} from "./documents";

export { homeFailure } from "./http";
