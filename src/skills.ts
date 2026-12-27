import { fileURLToPath } from 'node:url';
import { loadSkills } from '@modelcontextprotocol/server/ext/skills/node';

/** Tells an agent when and how to use this server. Clients without the Skills extension can read it as a resource. */
export const SKILL_URI = 'skill://scheduling/SKILL.md';

export const skills = await loadSkills(fileURLToPath(new URL('../skills', import.meta.url)), { strict: true });
