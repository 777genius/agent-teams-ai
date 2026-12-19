import React, { useMemo } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { Combobox } from '@renderer/components/ui/combobox';
import { Label } from '@renderer/components/ui/label';
import { getTeamColorSet } from '@renderer/constants/teamColors';
import { nameColorSet } from '@renderer/utils/projectColor';
import { Check } from 'lucide-react';

import type { TeamSummary } from '@shared/types';

interface LaunchScheduleTeamSelectorProps {
  teamByName: Record<string, TeamSummary>;
  selectedTeamName: string;
  onValueChange(value: string): void;
}

export const LaunchScheduleTeamSelector = ({
  teamByName,
  selectedTeamName,
  onValueChange,
}: LaunchScheduleTeamSelectorProps): React.JSX.Element => {
  const { t } = useAppTranslation('team');
  const teamOptions = useMemo(
    () =>
      Object.values(teamByName)
        .sort((a, b) => a.teamName.localeCompare(b.teamName))
        .map((team) => ({
          value: team.teamName,
          label: team.displayName || team.teamName,
          description: team.description || undefined,
          meta: { color: team.color },
        })),
    [teamByName]
  );
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{t('launch.schedule.team')}</Label>
      <Combobox
        options={teamOptions}
        value={selectedTeamName}
        onValueChange={onValueChange}
        placeholder={t('launch.schedule.selectTeam')}
        searchPlaceholder={t('launch.schedule.searchTeams')}
        emptyMessage={
          teamOptions.length === 0 ? t('launch.schedule.noTeams') : t('launch.schedule.noMatches')
        }
        disabled={teamOptions.length === 0}
        renderOption={(option, isSelected) => {
          const colorName = option.meta?.color as string | undefined;
          const colorSet = colorName ? getTeamColorSet(colorName) : nameColorSet(option.label);
          return (
            <>
              {isSelected ? (
                <Check className="mr-2 size-3.5 shrink-0 text-[var(--color-text)]" />
              ) : (
                <span
                  className="mr-2 size-3.5 shrink-0 rounded-full"
                  style={{ backgroundColor: colorSet.text }}
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  {isSelected ? (
                    <span
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: colorSet.text }}
                    />
                  ) : null}
                  <p className="truncate font-medium text-[var(--color-text)]">{option.label}</p>
                </div>
                {option.description ? (
                  <p className="truncate text-[var(--color-text-muted)]">{option.description}</p>
                ) : null}
              </div>
            </>
          );
        }}
      />
    </div>
  );
};
