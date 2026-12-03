/**
 * The template folder (ADR-0060 rule 1): `Templates/` at the top of a Private Space, matched without regard to case or
 * Unicode form. Timeline and `[[` link suggestions leave its pages out (rule 11); search, the tree and link resolution
 * do not.
 */
import { collisionKey } from "@thoth/domain";

export const TEMPLATES_FOLDER = "Templates";
const KEY = `${collisionKey(TEMPLATES_FOLDER)}/`;

/** True for anything inside the top-level `Templates` folder (any case or Unicode form). */
export const isTemplatePath = (path: string): boolean => collisionKey(path).startsWith(KEY);
