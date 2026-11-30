import { mentionMatcher, type MentionRequest } from "./memory-model.ts";

// One matcher for the worker's life: it keeps each memory's mentions while its hash and the titles stay the same.
const match = mentionMatcher();
self.onmessage = (e: MessageEvent<MentionRequest>) => self.postMessage(match(e.data));
