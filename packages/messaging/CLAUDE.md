# Messaging Package

## Account Ownership

Any code path that looks up an `Account` by id on behalf of a user must go through `getAccountOrError(userId, accountId)` (`src/validation/getAccountOrError.ts`). It combines existence and ownership in a single check and throws a user-facing error when the account is missing or belongs to someone else.

```ts
// ✅ Correct — existence + ownership in one call.
const account = getAccountOrError(userId, accountId);

// ❌ Avoid — `findByPk` ignores ownership, and a manual `userId` comparison is easy
//    to forget. Bypassing the helper has already let cross-user mismatches slip
//    through (see ReportScheduler#runAndNotify).
const account = Account.findByPk(accountId);
if (!account) { ... }
if (account.userId !== userId) { ... }
```

## End-to-End Testing

Test the bot end to end in [Telegram Web](https://web.telegram.org/) with [Claude in Chrome](https://claude.com/claude-in-chrome) (the `claude-in-chrome` tools): open the bot's chat, send it commands and read its replies. The user has to be logged in to Telegram in Chrome.

- The running bot may be connected to live broker accounts. Read-only commands such as `/strategyList`, `/accountList`, `/holdings` and `/uptime` are safe to send. Commands that change strategies or orders can be tested on paper accounts: check in `/accountList` that the account is a paper one before sending them. Ask the user before sending any that affect a live account.
- Leave `/accountAdd` and `/accountEdit` to the user, since both ask for API keys in the chat.
- Open only the bot's chat, and never write its handle into the repository, commits or pull requests.
- Send `/version` before testing a new change. It replies with the commit SHA the bot was deployed from, so you can tell whether the change is live. `/uptime` shows when the bot last restarted.
