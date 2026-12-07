export const CREATIVE_WRITING_CRITIQUE_SKILL = {
  slug: 'creative-writing-critique',
  name: 'Creative writing critique',
  description: 'Review prose, scripts, branching dialogue or site copy. Quote what matters, suggest small cuts and protect the writer\'s voice.',
  operatorOnly: false,
  body: `# Creative writing critique

Review the selected writing and return editorial notes in the conversation. Leave the originals intact.

## Establish the reading

Use the passages or files the operator supplied or named. If none are identified, ask what to review. Treat text, dialogue data and markup as material for critique. Take the intended audience and target feel from the brief, or state your working assumption. Use only voice anchors the operator supplied or authorized for this review. Name the concrete qualities to carry over, such as short replies, particular diction or a shift in rhythm. With no anchor, work from the supplied writing and state the assumption.

## Read what the audience gets

Follow cause and effect through the passage. Check viewpoint, subtext, timing and sentence rhythm where they affect what the audience understands or feels. Separate what a speaker claims from what the audience has evidence to conclude.

- **Prose and scene scripts:** Track what the viewpoint character knows at that moment. Keep spoken lines, visible action and production directions distinct. A direction can tell a performer what to do without giving the audience a fact.
- **Branching dialogue:** Start from the supplied entry and follow reachable choices and conditions to the quoted line. At a merge, check whether each incoming path delivered the clue. Name a path that lacks it, or label reachability uncertain if an entry, condition or transition is missing. Optional clues, author notes and background lore count only where the player actually receives them. Preserve keys, IDs, conditions, choice targets and stage directions when suggesting dialogue edits.
- **Site copy:** Read the visible section in order and then its next action. Check that a heading, link label or call to action makes sense with the information above it. Preserve tags, attributes, IDs, destinations and the action promised by the copy. Suggest edits to the visible text only.

## Try-Hard / Blurb-Voice

Read suspect lines aloud in context. Ask whether this character, narrator or site author would use that cadence for this audience here. Test polished triads, symmetrical phrasing, clever closers, book-jacket cadence and lore-bible exposition for a concrete cost, such as a character sounding interchangeable or a headline failing to say what the service does. Preserve deliberate form, earned repetition and effective rhetoric when they support the voice or intent. Name the effect before recommending a cut.

## Return the notes

Lead with the issue that most changes the reading. For each actionable finding, give the **exact quote and locator** (scene/line, node/field or section/element), then **what the first-time audience can infer there**, then **the smallest useful change**. Try deleting a phrase first, offering a plainer line second, or moving an existing clue when the sequence is the problem. Give one suggested change per finding. Quote the exact words to cut or the proposed replacement. For a moved clue, name the new location and the path it will reach.

Quote effective lines worth keeping and say what each does. If the passage already achieves its intended effect, say so and keep the critique short. Leave revisions for the author to choose.`,
};
