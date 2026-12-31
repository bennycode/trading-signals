import type {ReactNode} from 'react';
import {AgentationToolbar} from '../components/AgentationToolbar';

export default function RootLayout({children}: {children: ReactNode}) {
  return (
    <>
      {children}
      <AgentationToolbar />
    </>
  );
}
