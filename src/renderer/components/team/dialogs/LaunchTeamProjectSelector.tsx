import { ProjectPathSelector } from './ProjectPathSelector';

import type { ComponentProps } from 'react';

type Props = ComponentProps<typeof ProjectPathSelector> & { markEdited: () => void };
export const LaunchTeamProjectSelector = (props: Props) => (
  <ProjectPathSelector
    {...props}
    onCwdModeChange={(value) => {
      props.markEdited();
      props.onCwdModeChange(value);
    }}
    onSelectedProjectPathChange={(value) => {
      props.markEdited();
      props.onSelectedProjectPathChange(value);
    }}
    onCustomCwdChange={(value) => {
      props.markEdited();
      props.onCustomCwdChange(value);
    }}
  />
);
