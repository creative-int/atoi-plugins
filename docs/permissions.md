# Let your agent read without asking

Most Atoi tools do several things behind one name. `atoi_tasks` follows a Task, and it also applies its changes. If you tell your client to always allow a tool, you allow everything it does. These rules let your agent read in Atoi freely and still ask you before it sends, spends or changes something.

They cover the tools of the Atoi plugin only. An agent that may run shell commands can also use the `atoi` command, which these rules do not see.

## Claude Code

Check `claude --version` first: these rules need 2.1.352 or newer. An older version may not understand the `ask` rules, and then it would allow everything. Add this to `~/.claude/settings.json`, or to `.claude/settings.json` in one project. An `ask` rule wins over an `allow` rule.

```json
{
  "permissions": {
    "allow": [
      "mcp__plugin_atoi_atoi__*"
    ],
    "ask": [
      "mcp__plugin_atoi_atoi__atoi_projects(action:create)",
      "mcp__plugin_atoi_atoi__atoi_projects(action:update)",
      "mcp__plugin_atoi_atoi__atoi_projects(action:archive)",
      "mcp__plugin_atoi_atoi__atoi_projects(action:restore)",
      "mcp__plugin_atoi_atoi__atoi_workspace(action:create)",
      "mcp__plugin_atoi_atoi__atoi_workspace(action:update)",
      "mcp__plugin_atoi_atoi__atoi_workspace(action:bind)",
      "mcp__plugin_atoi_atoi__atoi_workspace(action:report)",
      "mcp__plugin_atoi_atoi__atoi_tasks(action:start)",
      "mcp__plugin_atoi_atoi__atoi_tasks(action:cancel)",
      "mcp__plugin_atoi_atoi__atoi_tasks(action:continue)",
      "mcp__plugin_atoi_atoi__atoi_tasks(action:apply)",
      "mcp__plugin_atoi_atoi__atoi_tasks(action:draft-pr)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:resolve)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:send)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:reply)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:steer)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:attach)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:retry)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:react)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:approve)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:deny)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:launch)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:pin)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:unpin)",
      "mcp__plugin_atoi_atoi__atoi_threads(action:stop)",
      "mcp__plugin_atoi_atoi__atoi_inbox(action:keep)",
      "mcp__plugin_atoi_atoi__atoi_inbox(action:edit)",
      "mcp__plugin_atoi_atoi__atoi_inbox(action:dismiss)",
      "mcp__plugin_atoi_atoi__atoi_inbox(action:approve)",
      "mcp__plugin_atoi_atoi__atoi_inbox(action:deny)",
      "mcp__plugin_atoi_atoi__atoi_inbox(action:snooze)",
      "mcp__plugin_atoi_atoi__atoi_ideas(action:refresh)",
      "mcp__plugin_atoi_atoi__atoi_ideas(action:answer)",
      "mcp__plugin_atoi_atoi__atoi_ideas(action:dismiss)",
      "mcp__plugin_atoi_atoi__atoi_plan(action:archive)",
      "mcp__plugin_atoi_atoi__atoi_plan(action:restore)",
      "mcp__plugin_atoi_atoi__atoi_automations(action:create)",
      "mcp__plugin_atoi_atoi__atoi_automations(action:update)",
      "mcp__plugin_atoi_atoi__atoi_automations(action:toggle)",
      "mcp__plugin_atoi_atoi__atoi_automations(action:trigger)",
      "mcp__plugin_atoi_atoi__atoi_automations(action:remove)",
      "mcp__plugin_atoi_atoi__atoi_channels(action:authorize)",
      "mcp__plugin_atoi_atoi__atoi_channels(action:revoke)",
      "mcp__plugin_atoi_atoi__atoi_channels(action:test)",
      "mcp__plugin_atoi_atoi__atoi_skills(action:enable)",
      "mcp__plugin_atoi_atoi__atoi_skills(action:disable)",
      "mcp__plugin_atoi_atoi__atoi_skills(action:remove)",
      "mcp__plugin_atoi_atoi__atoi_plugins(action:install)",
      "mcp__plugin_atoi_atoi__atoi_plugins(action:enable)",
      "mcp__plugin_atoi_atoi__atoi_plugins(action:disable)",
      "mcp__plugin_atoi_atoi__atoi_plugins(action:remove)",
      "mcp__plugin_atoi_atoi__atoi_settings(action:set)",
      "mcp__plugin_atoi_atoi__atoi_settings(action:unset)",
      "mcp__plugin_atoi_atoi__atoi_settings(action:authorize)",
      "mcp__plugin_atoi_atoi__atoi_settings(action:disconnect)"
    ]
  }
}
```

Atoi can add an action at any time, without an update of the plugin. It is allowed until it has its rule, so read this page again now and then.

## Codex

Codex cannot tell the actions of a tool apart, so allow only the tools that never change anything. Add this to `~/.codex/config.toml`:

```toml
[plugins."atoi@atoi".mcp_servers.atoi.tools.atoi_search]
approval_mode = "approve"

[plugins."atoi@atoi".mcp_servers.atoi.tools.atoi_usage]
approval_mode = "approve"

[plugins."atoi@atoi".mcp_servers.atoi.tools.atoi_doctor]
approval_mode = "approve"
```

`codex exec` runs with nobody there to answer, so it cancels every Atoi tool that is not allowed this way. Setting `default_tools_approval_mode` for the whole server would also allow everything that changes your account.
