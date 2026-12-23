# Workspace Outputs

Browse generated artifacts and exports for a workflow or cluster, then
preview, copy or move them within approved folders.

File links in conversations open the destination in the file viewer, including
links in peer messages. Relative Markdown destinations use the producing
workspace. If a destination is missing, the viewer shows the requested path.
Select the label of a local Markdown image to view it. The viewer shows the
resolved absolute path and offers choices when a filename search finds more
than one match. Audio and video use playback controls;
PDFs display in the viewer with a height that accounts for interface text size.
Peer messages keep their line breaks and file links. **FORWARD** uses the full
saved text of sent peer mail when available, including file link destinations.
On desktop, audio opens in a compact viewer and
video fits a larger viewing area without cropping. Resizing and **Reset size**
use separate saved sizes for audio, video and documents. Use **DOWNLOAD FILE**
when a browser cannot display a file, including TGA textures. A quoted link can open
the exact Gemini output recorded for another member of the same cluster. In a
saved Gemini Chat, open the exact link to an output recorded for that Chat. A
filename search checks recorded outputs and tracked project files before walking
folders. Small member folders share their unused search budget with the
remaining folders. If the initial search is incomplete, select a listed path to open
it or choose **SEARCH MORE** to look for other matches. Expand **Search
details** to see where Arco looked. Use the exact path when the wider search
reaches its limit. Missing files report where Arco looked.

In an ordinary Agent tab, cluster member or Chat, use an absolute link to
preview or download an ordinary file outside the project. These previews are
read-only. Protected files and unrelated workflow artifacts are refused.
Isolated members and Research clusters keep their existing file boundaries.
In an Agent tab or standard cluster conversation, open an absolute link into
`.arco/workflows/<id>/artifacts/` or `.arco/workflows/<id>/scratch/` to preview
or download a file in a project bound to the tab or a current standard
cluster member. The link can point to output from a replaced or removed
member or an earlier cluster in that project. These previews are read-only.
Arco refuses protected files, links that escape the artifact or scratch
folder, and workflow files in unrelated projects. Filename search, FILES and
writes still use their existing access rules.

Antigravity CLI tells Gemini agents and their sub-agents to keep intermediate
files in `.gemini/antigravity-cli/brain/<session id>/scratch/`. In an Agent
tab or standard cluster conversation, open an absolute link to an ordinary
file in that folder, or in a subfolder, to preview or download it. The link
can come from a current, replaced or removed member. These previews are
read-only and the files are not listed in Outputs or ARTIFACTS. Arco refuses
hidden names, logs, worktrees, metadata sidecars, resolved snapshots,
credentials, keys, and hard or symbolic links. The rest of `.gemini`,
including settings, sign-in state and transcripts, stays closed. Isolated
members, Research clusters, Chat, Incognito, FILES, filename search and writes
cannot use these links.

An inline code span that holds only one Markdown link, such as
`` `[notes.md](file:///work/notes.md)` ``, or only one `http:` or `https:`
address, opens like an ordinary link: a file opens in the viewer and a web
address opens in a new browser tab. Code with surrounding text and fenced code
blocks stay plain. A `#fragment` such as `#L10-L20` at the end of a local
`file://` link is ignored and the whole file opens; an escaped `%23` stays part
of the name. A `file://` link that names another host or carries a query is
not opened.

Conversation links to `.html` and `.htm` open in **PREVIEW**. Select **SOURCE**
to read the original markup. The static preview can display inline CSS,
relative stylesheets and images, and native audio and video controls. Put
assets next to the HTML file or in a subfolder. Arco checks permission for
each referenced file, including assets recorded for the same Gemini session.
Scripts, active navigation and network requests are blocked. Large previews
may omit assets. Use **SOURCE** or **DOWNLOAD FILE** for unsupported content.

Open **Workspace > Files > Outputs** in a workflow or cluster. Outputs stays
available after a generated-file preview is dismissed. **View in Outputs** on an
artifact preview opens the producing workflow's collection; in the Narrow
layout it first opens the side panel over the chat. A cluster combines
its members' outputs and identifies the producer; unrelated workflows in the same
project are excluded. Incognito and voice-operator workflows are excluded.

Search by title, filename, producer or location. Filter **All**, **Images**,
**Documents**, **Audio**, **Video** or **Other**. Entries appear newest first and
show their producing workflow, creation/update time, current location and file
information. Refresh updates the list without generating content. Missing files
retain their original provenance.

The list refreshes every five seconds, on window focus and on **Refresh**, in
place (`reconcileOutputs` in `client/src/components/RightPanel/outputsReconcile.ts`).
Entries still listed keep their position, so an edited file does not jump to the
top under the reader; new entries appear first and removed ones drop out. Scroll
position, focus, expanded titles and open File information stay. Overlapping
refreshes are dropped or superseded, and a failed refresh keeps the shown list
with the error beside it. When the file in an open preview changes, the preview
says so and **RELOAD** reads it again in place; it is hidden while there are
unsaved edits. When the file is removed or moved, the preview says so and keeps
the content it loaded.

By default the list shows only what was made for you: generated images, audio
and video, documents at the top level of the artifacts folder, Gemini artifacts,
and reports and exports. Code files and anything inside an artifact subfolder are working files,
shown when **All files** is ticked; a note under the filters says how many are
hidden. The server marks each entry with `primary` (`isPrimaryOutput` in
`server/src/outputs.ts`); the toggle is per view and resets when the panel reopens.

If the source is edited or replaced during **Move**, Arco keeps both files and reports the conflict. The original entry stays at the source; review the destination copy before retrying.

## Discovery and persistence

The collection joins files in each workflow's `artifacts` directory with durable
path-backed artifact events, supported completed Write/Edit/NotebookEdit events,
and scoped editor/media exports. Generated images saved in the project working
folder are included. Raw-tool recovery spills, hidden files, credentials, runtime
state and other workflows' artifact stores are excluded. The modal queue and the
currently active tab are not the inventory.

Per-workflow `outputs.json`, beside the workflow's event log, retains discovered
locations, original locations, copy/move records and derived-output links.
`events.jsonl` remains the durable event source. Replayed events and repeated scans
are deduplicated. A reconnect or restart can rebuild entries from those events
and artifact files. Listing reconciles at most 32 MiB of new event history per
refresh; artifact enumeration stops at depth eight and 2,000 entries per workflow.
Cluster responses show the newest 2,000 entries. Inline content is fetched only
when opened. The metadata file is bounded to 8 MiB. A damaged index is reported and left intact.

Antigravity CLI keeps finished artifacts in its own session folder,
`.gemini/antigravity-cli/brain/<session id>/`. On Linux, macOS and Windows,
Arco records the names present at the end of the turn in private Arco state,
bound to the project, workflow and ACP session. Outputs and ARTIFACTS list
the originals. Select Preview to read a document or image, or Download in
Outputs to keep a separate copy. Edits to the original appear on refresh.
Removing the original removes it from the list. A preview already open keeps
the content it loaded.

Only regular files up to 25 MiB are eligible, up to three folders deep.
A workflow can retain up to 2,000 registered names, including from a single
session. A bounded turn-end scan keeps previously registered names if it
reaches its limit. Hidden entries, uploads, logs, scratch folders,
worktrees, metadata sidecars, resolved snapshots and hard or symbolic links
are excluded. Fenced researchers keep their files private. Every preview and
download checks the opened file and reads at most its inspected size.

Gemini chat links use local `file://` URLs. The viewer decodes the name once,
including escaped spaces, `#` and `%`, and looks it up in the workflow's
registered session files. If a recorded session omitted a file, choose
**REFRESH GEMINI OUTPUTS** in the file viewer. Arco checks that same session
again and reopens the full path without running a model turn. The file must
pass the usual registration checks. The action is available for older sessions
that still have a private output record. Other sessions keep their records. The same output record
format works after a program rollback. The session folder is never added
to the browser, editor or media roots. The workflow's other output files keep their usual
editing and transfer controls.

Ordinary changed project files are not classified as generated. Unsupported
provider write-tool forms may require saving the result into the workflow's
artifacts directory. Older stem events that recorded only a directory cannot
identify all exported filenames; new stem events record the exact file paths.
Inline text/code artifacts remain inline until **Save a copy** explicitly exports
a file. Nothing invents a disk file for an inline artifact.

## Preview, edit and save

Images, audio and video use the existing media viewers and editors. Supported
text documents use the existing text viewer/editor. Clicking an entry's name (or
its image) opens the preview when one exists. PDF, office documents and other
types without a preview open in the computer's default app instead, and every
file-backed entry also has **OPEN** and **Download**. HTML, scripts and
unknown files are never executed as previews. Media playback remains an explicit
viewer action. Opens retain the producing workflow and working folder even when
another tab was active.

**OPEN** works only on the computer Arco runs on: the server resolves the
registered output (never a path from the page), checks the file exists and hands
it to the system opener (`xdg-open`, `open`, or the Windows shell handler with
the path as one argument). **OPEN** is hidden for programs, scripts and files
with no extension. Clicking a refused filename such as `setup.exe` explains why
Arco cannot open it and points to **Download**. **OPEN** is also hidden in Docker
or on a machine without a desktop.

Editor saves and exported variants appear under their producing workflow. A
variant derived from a tracked output retains its origin association. Existing
editor overwrite confirmations and media-operation requirements remain in force;
a collection entry does not install FFmpeg or a model.

**Save a copy** opens the shared directory picker with a filename. Select
**Create folder** to open the new-folder fields. The folder list fills the
dialog, which can be resized or maximized. Review the
source and destination, then choose **Save copy**. The original remains available.
On systems with POSIX permissions, the saved file is owner-only (mode 0600), for
both inline text and existing output files. **Move** is a separate action for
disk files: review both locations, then confirm **Move output**. Existing files
are never silently overwritten. A stale dialog must be refreshed if another
action already moved the output.

Copy and move destinations may be in the home folder or an existing approved
project or enabled media folder. Protected Arco and Git state, other protected
folders and symlink escapes remain refused. The result stays in the dialog until
it is closed. A failed request names the reason; a lost connection asks for the
source and destination to be checked before retrying. Only the exact chosen home
destination is authorized for later output access. A move saves the destination
and durable location mapping before removing the source; destination or metadata
failure leaves the source intact. Existing indexed and artifact-path links resolve
to the moved location. Removing an external file produces a missing-file state;
Outputs does not offer destructive cleanup.

**MOVE TO PROJECT** on an artifact offers **KEEP IT PRIVATE** or **ADD TO
PROJECT FILES**. Before a copy, review the destination, Git ignore and public
repository status, size and content findings. Files not fully scanned are listed
by name: binary files other than images and recordings, where only runs of
readable text are scanned, and files past the findings limit (1,000 findings per
file, 2,000 per copy; the rest of the file is hashed but not scanned). Copying them into a public repository outside Git ignore requires a
second confirmation. Projects opened through a linked parent folder are supported;
links within the artifact remain refused. The original stays in the artifact
store; Arco does not stage or commit the copy. A large-artifact warning offers
**KEEP** to protect the artifact from cleanup or **DISMISS**.

A kept artifact shows **Kept** with **UNKEEP** beside it (the listing carries
`keptBy`, the KEEP mark that covers the file). UNKEEP asks first and removes that
mark: the file's own, a kept folder above it, or the one on the whole
conversation. No file is changed.

## Related links

- [Feature reference](FEATURES.md)
- [Media studio](MEDIA_STUDIO.md)
- [Documentation style](STYLE.md)
