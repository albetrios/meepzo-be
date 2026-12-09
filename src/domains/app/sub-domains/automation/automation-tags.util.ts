import { AUTOMATION_TAGS_WHEN_DEFAULT } from './automation.constants.js';
import type { AutomationSteps } from './automation-steps.dto.js';

/**
 * The tag list as it is stored (AL8, L-D13): each tag trimmed with its inner spaces collapsed to one,
 * a blank one and a tag that differs only in case dropped — the first spelling kept.
 */
export function cleanAutomationTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const tag of tags) {
    const text = tag.trim().replaceAll(/\s+/g, ' ');
    if (text === '') continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(text);
  }
  return cleaned;
}

/**
 * The steps with the tag step's `when` filled — `sent` when absent (AL8, L-D19): what a save writes
 * and what an automation saved before AL8 is answered with. Steps without a tag step as they are.
 */
export function withAutomationTagsWhen(steps: AutomationSteps): AutomationSteps {
  if (steps.tags === undefined || steps.tags.when !== undefined) return steps;
  return { ...steps, tags: { ...steps.tags, when: AUTOMATION_TAGS_WHEN_DEFAULT } };
}
