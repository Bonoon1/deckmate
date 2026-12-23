import { health, reply } from "../../../server/live.ts";

export const dynamic = "force-dynamic";
export const GET = async () => reply({ services: await health() });
