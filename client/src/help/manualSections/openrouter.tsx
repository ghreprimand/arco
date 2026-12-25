import type { Section } from '../../components/UserManual/manualTypes';
import { Code, Table, Sub } from '../../components/UserManual/components';
import { DocRef } from '../../components/help/DocRef';

export const openrouterGuide: Section[] = [{
  id: 'openrouter', group: 'Providers', title: 'OpenRouter - API key, models, caching and compaction',
  body: <>
  <p>
  <strong>OPENROUTER</strong> is a hosted API that reaches models from many
  vendors with one key. Usage is billed by OpenRouter per request.
  </p>
  <Sub>Set up</Sub>
  <ol>
  <li>Create an API key at openrouter.ai.</li>
  <li>Open Settings &gt; Providers &amp; models &gt; <strong>OPENROUTER</strong>, paste the key and select <strong>SAVE KEY</strong>.</li>
  <li>Read the result of the key check under the field. <strong>TEST KEY</strong> repeats it.</li>
  <li>Start an Agent or Chat tab, choose OPENROUTER and pick a model.</li>
  </ol>
  <p>
  The key is kept in Arco's protected sign-in file, readable only by your
  user. Arco never shows it again, never writes it to settings and leaves it
  out of support bundles.
  </p>
  <p>
  <strong>CLEAR KEY</strong> removes the saved key from this machine. Revoke
  the key at openrouter.ai if it should stop working everywhere.
  </p>
  <p>
  A server started with <Code>OPENROUTER_API_KEY</Code> set uses that key until
  one is saved in Settings.
  </p>
  <Sub>Models</Sub>
  <p>
  Model fields are searchable. Type part of a name, or a full slug such as{' '}
  <Code>author/model</Code>, including a slug that is not in the list.
  </p>
  <p>
  With nothing pinned, the fields list the whole OpenRouter catalog. Pin the
  models you use under <strong>CATALOG</strong> in Settings to get a short
  list, in the order you pinned them.
  </p>
  <p>
  Each catalog row shows whether the model takes tools, images and reasoning,
  and its context size. A model marked <strong>no tools</strong> cannot act as
  an agent; use Text-only for it.
  </p>
  <Sub>Where it works</Sub>
  <Table headers={['Works', 'Not in this release']} rows={[
  ['Agent tabs, Chat tabs with WEB, cluster Directors and workers', 'Utility agent'],
  ['Review, Second Opinion, Compare, Research, Handoff and Spawn', 'Smart AUTO-PICKUP evaluator'],
  ['Several tabs and members at the same time', 'Voice Computer mode, ISOLATED members and researchers'],
  ]} />
  <p>
  OpenRouter is not a local model. Its turns are never queued behind each
  other, and FREE VRAM does not touch it.
  </p>
  <Sub>Request options</Sub>
  <p>
  The creator, CONFIG and the cluster member forms have four optional fields:
  Temperature (0 to 2), Min P (0 to 1), Repetition penalty (0 to 2) and
  Frequency penalty (-2 to 2). A blank field is not sent.
  </p>
  <p>
  <strong>Text-only (no tools)</strong> is for writing models that cannot call
  tools. Arco offers no tools and refuses any tool call, so the agent cannot
  read files, run commands or use the cluster tools.
  </p>
  <p>
  <strong>Lean context</strong> leaves out the project knowledge base, the
  skills list, the plan note, the shared cluster plan and the Director's
  open-work list. The role, the cluster rules and the tools stay. Turning
  Text-only on turns Lean context on; turn it off again to send the full
  context to a text-only model.
  </p>
  <p>
  A Text-only cluster member still takes part in mail. When it has mail, Arco
  puts the messages in its prompt and sends its reply back to the members who
  wrote. It does not see the shared plan or the task board. A message typed in
  its own tab while no mail is waiting is answered there and sent to nobody.
  </p>
  <p>
  A reply too long for one message is cut, and the full text is saved in the
  member's artifacts at the path given in the message.
  </p>
  <p>
  EFFORT is sent to models that support reasoning. <strong>None</strong> sends
  nothing and leaves the model's default.
  </p>
  <Sub>Prompt caching and cost</Sub>
  <p>
  Arco sends the conversation in the same order every turn and only adds to
  the end, so a vendor that caches prompts can reuse the earlier part at its
  cached price. USAGE shows cached input tokens and the cost OpenRouter
  reported.
  </p>
  <p>
  Whether a cache is used, and what it costs, depends on the model's vendor.
  Changing the model starts a new cache.
  </p>
  <Sub>Compaction</Sub>
  <p>
  <strong>COMPACT</strong> asks the tab's own model for one summary and saves
  it. Later turns send the system prompt, that summary and the turns since.
  The conversation on screen is not changed.
  </p>
  <p>
  In Agent tabs and cluster members, automatic compaction does the same
  between turns when the context reaches its threshold, 90% unless changed in
  CONFIG. Chat tabs compact only with COMPACT. The summary request is billed
  like any other request.
  </p>
  <p>
  If a summary cannot be made, the full history is still sent and a notice
  says why. Use HANDOFF when the context is full.
  </p>
  <Sub>Errors</Sub>
  <Table headers={['Message', 'What to do']} rows={[
  ['Rejected the API key (401)', 'Save a working key in Settings.'],
  ['Insufficient credits (402)', 'Add credits or raise the key limit at openrouter.ai.'],
  ['No endpoint for this model (404)', 'Check the slug or pick another model.'],
  ['Rate limit reached (429)', 'Wait, then send again.'],
  ]} />
  <Sub>Endpoint</Sub>
  <p>
  <strong>ENDPOINT</strong> in Settings points Arco at a compatible gateway.
  It must be <Code>https://</Code>. Plain <Code>http://</Code> is accepted only
  for this machine, so the key is never sent unencrypted over a network.
  </p>
  <p>See <DocRef>docs/PROVIDERS.md</DocRef> for the request details.</p>
  </>,
}];
