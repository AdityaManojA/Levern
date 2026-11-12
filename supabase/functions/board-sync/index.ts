// Works out the signed-in person's leaderboard EXP from their own synced data and writes it.
// The work is in ../_shared/handlers.js; the EXP maths is the app's own (app/js/stats.js), copied next to
// this function by scripts/copy-functions-shared.mjs before deploying.
// @ts-nocheck: this file runs in Deno, not in the app
import { boardSync } from "../_shared/handlers.js";
import { makeDeps } from "../_shared/deps.js";
import { computeEntry, nextEntry } from "../_shared/app/boardserver.js";
import { unpackBytes, fromB64 } from "../_shared/app/pack.js";

const deps = makeDeps(Deno.env.toObject(), { computeEntry, nextEntry, unpack: (data: string, z: boolean) => unpackBytes(fromB64(data), z) });
Deno.serve((req: Request) => boardSync(req, deps));
