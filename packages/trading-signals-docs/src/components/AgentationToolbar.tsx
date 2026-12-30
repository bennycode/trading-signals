'use client';

import {lazy, Suspense} from 'react';

/** Imported in development only, which keeps the library out of the deployed site. */
const Agentation =
  process.env.NODE_ENV === 'development'
    ? lazy(async () => ({default: (await import('agentation')).Agentation}))
    : null;

/** Lets you annotate elements of the site in the browser for a coding agent, which reads the notes through `agentation-mcp`. */
export function AgentationToolbar() {
  return (
    Agentation && (
      <Suspense>
        <Agentation endpoint="http://localhost:4747" />
      </Suspense>
    )
  );
}
