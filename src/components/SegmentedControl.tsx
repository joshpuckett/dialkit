import { mountSegmentedControl } from '../vanilla';
import type { SegmentedControlProps } from '../vanilla';
import { useIsland } from './island';

export function SegmentedControl<T extends string>(props: SegmentedControlProps<T>) {
  return useIsland<SegmentedControlProps<T>>(mountSegmentedControl, props, 'dialkit-segmented-host');
}
