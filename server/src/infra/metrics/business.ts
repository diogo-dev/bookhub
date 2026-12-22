import { Counter } from "@prometheus-io/client";

export const loansCreated = new Counter({
  name: "bookhub_loans_created_total",
  help: "Loans created",
});

export const loansReturned = new Counter({
  name: "bookhub_loans_returned_total",
  help: "Loans returned",
});

export const reservationsCreated = new Counter({
  name: "bookhub_reservations_created_total",
  help: "Reservations created",
});
