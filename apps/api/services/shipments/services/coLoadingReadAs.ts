import { AGENT_ROLE } from "../../../lib/agentRole";
import { serviceActor, type ServiceActor } from "../../../lib/outbox/serviceIdentity";

/**
 * Who our users and costs are read as, to tell our own people what somebody did: a handling agent's account may read
 * neither (lib/agentRole), so for what an agent does they are read as the company's service identity. Undefined for
 * anybody else: read as themself.
 */
export const readAs = async (role: string | undefined, companyId: string): Promise<ServiceActor | undefined> => (role === AGENT_ROLE ? serviceActor(companyId) : undefined);
