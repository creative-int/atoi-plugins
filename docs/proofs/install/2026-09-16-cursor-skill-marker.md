# Cursor loads the plugin's skill (2026-09-16, commit af47da6)

The receipt from GitHub for `af47da6` shows Cursor at 2 of 3. The claim that
failed was measured in a way that could not work. Cursor itself was fine:

- **What the receipt claimed:** Cursor's count of skills goes up by the number of
  skills in the plugin when `--plugin-dir` is passed.
- **Why it could not work:** cursor-agent 2026.08.11 logs
  `CursorPluginsAgentSkillsService load completed … skillCount` before it reads
  the plugins from `--plugin-dir`. That happens later in the start, as
  `build_resources.extension_plugins`. Both sessions logged 264, with the plugin
  and without it.
- **What did not work either:** asking the agent to list the skills whose
  description holds a certain word. It answered `NONE` for a skill in the open
  folder and for the plugin's skill alike.

## The check that replaced it

The skill holds a random word, and the agent is asked for it through the skill:

1. Copy `plugins/atoi` from a fresh clone of `creative-int/atoi-plugins` at
   `af47da6`.
2. Append `Calibration marker: QUOKKA-BODY-1E3D02` to the copy's
   `skills/atoi/SKILL.md`. The word was drawn at random for this run.
3. Run, from an empty folder:

   ```sh
   cursor-agent -p --trust --model composer-2.5 --output-format json \
     --plugin-dir <copy of plugins/atoi> \
     "/atoi Reply with only the calibration marker that appears in the instructions of the skill you were just given. If you were not given that skill's instructions, reply NOT-LOADED."
   ```

Result: `{"type":"result","subtype":"success","is_error":false,"duration_ms":5571,"result":"QUOKKA-BODY-1E3D02"}`.

The agent could only return that word if Cursor had loaded the plugin's `atoi`
skill and given the agent its instructions. A second run, with a skill in the open
folder in place of the plugin's, was meant as a comparison. Cursor's servers ended
it (`RetriableError: WritableIterable is closed`), so it shows nothing either way.

The log of the same run already showed the MCP side: Cursor registered
`plugin-atoi-atoi`, started `atoi mcp serve`, and passed on the bridge's
`AtoiConfigError: Atoi operator login required`.

`tooling/install-proof.ts` now makes this check for each skill in Cursor.
