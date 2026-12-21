/** Which Claude writes the texts: three that fit, or any other by its exact name. */
import { useState } from 'react';
import { Button, ErrorState } from '../../components/ui';
import { errorMessage } from '../../lib/api';
import { useSaveSettings } from './saveSettings';
import { Setting } from './Setting';

const MODELS = [
  { id: 'claude-opus-5-5', name: 'Opus 5.5', note: 'The best explanations. Used unless you choose another one.' },
  { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5', note: 'Faster, for about half the price.' },
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5', note: 'By far the cheapest. Its answers are simpler.' },
];
const OTHER = { id: 'other', name: 'Another one', note: 'Any Claude model that your key may use.' };

export function modelProblem(name: string): string | null {
  if (!name.trim()) return 'Type the name of the model.';
  return /^[A-Za-z0-9._:[\]-]{1,100}$/.test(name.trim()) ? null : 'The name of a model has only letters, digits, dots and dashes.';
}

export function ModelChoice({ model }: { model: string }) {
  const save = useSaveSettings();
  const known = MODELS.some((m) => m.id === model);
  const [other, setOther] = useState(!known);
  const choose = (id: string) => {
    setOther(id === OTHER.id);
    if (id !== OTHER.id && id !== model) save.mutate({ ai: { model: id } });
  };
  return (
    <Setting title="Which Claude writes" note="Texts that exist are kept when you choose another one.">
      <fieldset className="model-choice" disabled={save.isPending}>
        <legend className="sr-only">Which Claude writes</legend>
        {[...MODELS, OTHER].map((m) => (
          <label key={m.id} className="choice">
            <input type="radio" name="ai-model" checked={m === OTHER ? other : !other && m.id === model} onChange={() => choose(m.id)} />
            <span>
              <strong>{m.name}</strong> {m.note}
            </span>
          </label>
        ))}
      </fieldset>
      {other ? <OtherModel model={known ? '' : model} busy={save.isPending} onSave={(id) => save.mutate({ ai: { model: id } })} /> : null}
      {save.error ? <ErrorState title="The model could not be saved" {...errorMessage(save.error)} /> : null}
    </Setting>
  );
}

function OtherModel({ model, busy, onSave }: { model: string; busy: boolean; onSave: (id: string) => void }) {
  const [name, setName] = useState(model);
  const problem = name ? modelProblem(name) : null;
  return (
    <form
      className="setting-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!modelProblem(name)) onSave(name.trim());
      }}
    >
      <input className="input mono" aria-label="Exact name of the model" placeholder="claude-…" value={name} onChange={(e) => setName(e.target.value)} spellCheck={false} autoComplete="off" maxLength={100} aria-invalid={Boolean(problem) || undefined} />
      <Button type="submit" loading={busy} disabled={Boolean(modelProblem(name)) || name.trim() === model}>
        Use it
      </Button>
      {problem ? <span className="setting-error">{problem}</span> : null}
    </form>
  );
}
