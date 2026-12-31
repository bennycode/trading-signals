# Trading Signals Docs

The documentation website for the packages in this repository.

```bash
npm run dev
```

## Give feedback to Claude Code

In development, every page shows the [Agentation](https://www.agentation.com/) toolbar. Click an element, write a note, and Claude Code can read it through the MCP server in the repository's `.mcp.json`.

To let the toolbar's [Send](https://agentation.com/features#toolbar-controls) button wake Claude Code, start it from the repository root with this flag:

```bash
claude --dangerously-load-development-channels server:agentation
```

The flag is needed because [channels](https://code.claude.com/docs/en/channels-reference) are still in preview. Without it, Send looks successful but Claude doesn't get the message. You can still ask it to read your notes.
