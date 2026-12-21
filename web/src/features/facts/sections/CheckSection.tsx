import { CircleCheck, CodeXml, Info, Wrench, type LucideIcon } from 'lucide-react';
import type { CheckItem } from '@codeatlas/shared';
import { FactGroups } from '../FactGroups';
import type { FactGroup, SectionModel } from '../model/types';

const SIGN: Record<CheckItem['group'], { Icon: LucideIcon; tone: string }> = {
  fix: { Icon: Wrench, tone: 'warn' },
  know: { Icon: Info, tone: 'info' },
  fine: { Icon: CircleCheck, tone: 'ok' },
  developer: { Icon: CodeXml, tone: 'plain' },
};

function sign(group: FactGroup) {
  const { Icon, tone } = SIGN[group.id as CheckItem['group']];
  return <Icon size={17} aria-hidden className={`check-sign ${tone}`} />;
}

export function CheckSection({ section }: { section: SectionModel }) {
  return (
    <>
      {section.groups.some((g) => g.id === 'fix') ? null : <p className="fact-nothing">Nothing was found that needs fixing.</p>}
      <FactGroups groups={section.groups} icon={sign} />
    </>
  );
}
