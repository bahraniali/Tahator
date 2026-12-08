/**
 * A one-line reason asked in place (under the row that needs it), instead of a dialog: drop a card, finish a task with a note, mark a price.
 *
 * Rules: the parent sends the text and shows the server's error; empty text is sent too, so the server's message says what is missing.
 * Never: decides whether a reason is needed (the server does).
 */
import { useState } from 'react';
import { Button, Field, Input } from './ui.tsx';
import { UI_LABEL } from '../../../shared/glossary.ts';

export function InlineReason(props: { label: string; busy: boolean; onCancel: () => void; onSubmit: (reason: string) => void }) {
  const [v, setV] = useState('');
  return (
    <div className="mt-2 space-y-2 rounded-ctl bg-sunken p-2">
      <Field label={props.label}><Input value={v} onChange={setV} /></Field>
      <div className="flex gap-2">
        <Button busy={props.busy} onClick={() => props.onSubmit(v)}>{UI_LABEL.save}</Button>
        <Button variant="secondary" onClick={props.onCancel}>{UI_LABEL.close}</Button>
      </div>
    </div>
  );
}
