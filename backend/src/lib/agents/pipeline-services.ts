import type { embedTexts, invokeStructured } from "../llm.js";
import type { researchTopic } from "./web-research.js";
export type PipelineServices = { embedTexts: typeof embedTexts; invokeStructured: typeof invokeStructured; researchTopic?: typeof researchTopic };
