/** The network's name as the Duel's screens print it. */
import { isLocal } from "../../lib/chain.ts";

export const NETWORK = isLocal ? "Local node" : "Sepolia";
