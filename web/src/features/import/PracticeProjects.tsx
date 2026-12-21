/** The small complete projects that come with CodeAtlas. One press reads one and opens it. */
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Loader2 } from 'lucide-react';
import type { DemoInfo, ImportJsonRequest, ImportResponse } from '@codeatlas/shared';
import { ErrorState, List, ListSkeleton, Row } from '../../components/ui';
import { api, errorMessage, postJson } from '../../lib/api';
import { projectBase } from '../../lib/nav';
import { count } from '../../lib/words';
import { useDemos, useProjects } from '../project/hooks';

/** for somebody who has never programmed; the description that comes with the project is written for programmers */
const PLAIN_WORDS: Record<string, string> = {
  taskboard: 'A small to-do list with a web page, a server and a database. The easiest way to see how the parts of an app fit together.',
  filingqa: 'Answers questions about three made-up company reports. Shows how a program finds the right passages and asks AI with them.',
};

/** The easiest one first. */
const byEase = (a: DemoInfo, b: DemoInfo) => a.fileCount - b.fileCount;

/** `except` leaves out the ones that are on the same page already. */
export function PracticeProjects({ except = [] }: { except?: string[] }) {
  const demos = useDemos();
  const projects = useProjects();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const add = useMutation({
    mutationFn: (demoId: string) => postJson<ImportResponse>(api.importProject(), { kind: 'demo', demoId } satisfies ImportJsonRequest),
    onSuccess: ({ project }) => {
      void qc.invalidateQueries({ queryKey: ['projects'] });
      // reading takes a moment; the page of the project shows how far it is
      navigate(projectBase(project.id));
    },
  });

  if (demos.isPending) return <ListSkeleton rows={2} label="Loading the practice projects" />;
  if (demos.error) return <ErrorState title="The practice projects could not be loaded" {...errorMessage(demos.error)} onRetry={() => void demos.refetch()} />;
  return (
    <>
      <List label="Practice projects">
        {demos.data.filter((d) => !except.includes(d.id)).sort(byEase).map((demo) => {
          const there = projects.data?.find((p) => p.source.demoId === demo.id);
          return (
            <Row
              key={demo.id}
              title={demo.name}
              note={PLAIN_WORDS[demo.id] ?? demo.description}
              end={
                <>
                  {count(demo.fileCount, 'file')}
                  {add.isPending && add.variables === demo.id ? <Loader2 size={18} className="spin-icon" aria-label="Opening" /> : <ArrowRight size={18} aria-hidden />}
                </>
              }
              {...(there ? { to: projectBase(there.id) } : { onOpen: () => !add.isPending && add.mutate(demo.id) })}
            />
          );
        })}
      </List>
      {add.error ? <ErrorState title="The practice project could not be opened" {...errorMessage(add.error)} /> : null}
    </>
  );
}
