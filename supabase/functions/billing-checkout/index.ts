// Start a Levern Plus subscription: returns the Stripe Checkout address.
// The work is in ../_shared/handlers.js (tested in app/tests/server-functions.test.js); this file only
// connects it to Supabase's function runtime (Deno).
// @ts-nocheck: this file runs in Deno, not in the app
import { billingCheckout } from "../_shared/handlers.js";
import { makeDeps } from "../_shared/deps.js";

const deps = makeDeps(Deno.env.toObject());
Deno.serve((req: Request) => billingCheckout(req, deps));
