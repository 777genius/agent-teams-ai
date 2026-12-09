import { useAppTranslation } from '@features/localization/renderer';
import { Label } from '@renderer/components/ui/label';
import { Tooltip, TooltipContent, TooltipTrigger } from '@renderer/components/ui/tooltip';
import { getTeamColorSet, getThemedBadge } from '@renderer/constants/teamColors';
import { cn } from '@renderer/lib/utils';

import type { JSX } from 'react';

const TEAM_COLOR_NAMES = [
  'blue',
  'green',
  'red',
  'yellow',
  'purple',
  'cyan',
  'orange',
  'pink',
] as const;

export const CreateTeamColorField = ({
  value: teamColor,
  onChange: setTeamColor,
  isLight,
}: {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly isLight: boolean;
}): JSX.Element => {
  const { t } = useAppTranslation('team');
  return (
    <div className="space-y-1.5">
      <Label>{t('create.fields.color')}</Label>
      <div className="flex flex-wrap gap-2">
        {TEAM_COLOR_NAMES.map((colorName) => {
          const colorSet = getTeamColorSet(colorName);
          const isSelected = teamColor === colorName;
          return (
            <Tooltip key={colorName}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className={cn(
                    'flex size-7 items-center justify-center rounded-full border-2 transition-all',
                    isSelected ? 'scale-110' : 'opacity-70 hover:opacity-100'
                  )}
                  style={{
                    backgroundColor: getThemedBadge(colorSet, isLight),
                    borderColor: isSelected ? colorSet.border : 'transparent',
                  }}
                  aria-label={colorName}
                  onClick={() => setTeamColor(isSelected ? '' : colorName)}
                >
                  <span
                    className="size-3.5 rounded-full"
                    style={{ backgroundColor: colorSet.border }}
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent>{colorName}</TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
};
