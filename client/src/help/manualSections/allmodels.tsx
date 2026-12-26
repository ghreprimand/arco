import type { Section } from '../../components/UserManual/manualTypes';
import { Code, Table, Sub } from '../../components/UserManual/components';
import { DocRef } from '../../components/help/DocRef';

export const allmodelsGuide: Section[] = [{
  id: 'allmodels', group: 'Providers', title: 'ALLMODELS - API key, model names and options',
  body: <>
  <p>
  <strong>ALLMODELS</strong> (allmodels.io) is a hosted API that speaks the
  OpenAI format. Usage is billed by ALLMODELS per request.
  </p>
  <Sub>Set up</Sub>
  <ol>
  <li>Create an API key at allmodels.io.</li>
  <li>Open Settings &gt; Providers &amp; models &gt; <strong>ALLMODELS</strong>, paste the key and select <strong>SAVE KEY</strong>.</li>
  <li>Read the result of the key check under the field. <strong>TEST KEY</strong> repeats it.</li>
  <li>Start an Agent or Chat tab, choose ALLMODELS and type a model name.</li>
  </ol>
  <p>
  The key is kept in Arco's protected sign-in file, readable only by your
  user. Arco never shows it again, never writes it to settings and leaves it
  out of support bundles. It is separate from an OpenRouter key.
  </p>
  <p>
  <strong>CLEAR KEY</strong> removes the saved key from this machine. Revoke
  the key at allmodels.io if it should stop working everywhere.
  </p>
  <p>
  A server started with <Code>ALLMODELS_API_KEY</Code> set uses that key until
  one is saved in Settings.
  </p>
  <Sub>Model names</Sub>
  <p>
  Type the model name as ALLMODELS lists it; it is sent exactly as typed. A
  wrong name fails when the turn runs, and the turn shows what ALLMODELS
  answered.
  </p>
  <p>
  <strong>MODEL LIST</strong> in Settings shows the models ALLMODELS reports.
  To keep a short list of the models you use:
  </p>
  <ol>
  <li>Type part of a name in the search field.</li>
  <li>Select <strong>ADD</strong> beside a model. It moves to <strong>FAVORITE MODELS</strong>.</li>
  <li>For a model the list does not show, type its full name and select <strong>ADD</strong> beside the field, or press Enter.</li>
  <li>Select <strong>REMOVE</strong> to take a favorite off the list.</li>
  </ol>
  <p>
  Model fields offer the favorites. With no favorites they offer the reported
  models. Any other name can still be typed.
  </p>
  <p>
  The list is optional. <strong>REFRESH</strong> reads it again; Arco
  otherwise keeps it for five minutes. If ALLMODELS does not answer with a
  list, a warning shows under the search field and everything else works as
  before: no turn waits for the list or checks a name against it.
  </p>
  <Sub>What differs from OpenRouter</Sub>
  <Table headers={['Subject', 'ALLMODELS']} rows={[
  ['Model field', 'Any name with no spaces, whether or not MODEL LIST shows it.'],
  ['EFFORT', 'None, Low, Medium, High or Max. None sends nothing.'],
  ['Tools', 'Always offered. Turn on Text-only for a model that cannot call tools; Arco never turns it on by itself.'],
  ['Images', 'Always sent when attached. A model that takes no images answers with an error.'],
  ['Context meter', 'Measured against the context size MODEL LIST reports for the model, or 128,000 tokens when it reports none. Use COMPACT sooner with a smaller model.'],
  ['Cached input and cost', 'Shown only when ALLMODELS reports them.'],
  ]} />
  <Sub>What is the same</Sub>
  <p>
  Temperature, Min P, Repetition penalty, Frequency penalty,{' '}
  <strong>Text-only (no tools)</strong> and <strong>Lean context</strong> are
  in the creator, CONFIG and the cluster member forms. A blank number is not
  sent. COMPACT and automatic compaction save a summary that later turns send
  in place of the older history.
  </p>
  <p>
  A Text-only cluster member gets its mail in its prompt and its reply goes
  back to the sender. See the OpenRouter section for each of these.
  </p>
  <p>
  ALLMODELS works in Agent tabs, Chat tabs with WEB, clusters, Review, Second
  Opinion, Compare, Research, Handoff and Spawn, with several turns at the
  same time. It is not offered for the Utility agent, the Smart AUTO-PICKUP
  evaluator, Voice Computer mode, ISOLATED members or researchers.
  </p>
  <Sub>Endpoint</Sub>
  <p>
  <strong>ENDPOINT</strong> in Settings replaces the address{' '}
  <Code>https://api.allmodels.io/oai</Code>. It must be https://, or http://
  on this machine only, so the key is never sent unencrypted over a network.
  </p>
  <p>See <DocRef>docs/PROVIDERS.md</DocRef> for the request details.</p>
  </>,
}];
