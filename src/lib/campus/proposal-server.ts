import "server-only";
import { getDb } from "../../db/client";
import { createCampusStore } from "./store";
import { interpretCampusLocally } from "./local-interpreter";
import { createCampusProposalService } from "./proposals";

export const campusProposalService = createCampusProposalService({
  store: () => createCampusStore(getDb()),
  readWorkspace: (actor) => createCampusStore(getDb()).readWorkspace(actor),
  interpret: async (text, role, candidates) => interpretCampusLocally(text, role, candidates),
});
