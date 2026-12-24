import { Component, createRef } from 'react';
import { blockPlaces, glideFrom } from '../block-glide';
import { reducedMotion } from '../motion';

interface Props {
  /** What the list shows. Only when it changes, something moves. */ on: string;
  /** The page around it, as everything below the list moves as well. */ within: string;
}

/** For lists that change by themselves, for example because something was decided. It belongs into the part that owns the list,
 * because it has to look at the page right before and right after React changes it. */
export class ListGlide extends Component<Props> {
  private mark = createRef<HTMLElement>();
  private page = () => this.mark.current?.closest<HTMLElement>(this.props.within);

  override getSnapshotBeforeUpdate(before: Props) {
    const page = this.page();
    return page && before.on !== this.props.on && !reducedMotion() ? blockPlaces(page) : null;
  }

  override componentDidUpdate(_: Props, __: unknown, places: ReturnType<typeof blockPlaces> | null) {
    const page = this.page();
    if (page && places) glideFrom(page, places);
  }

  override render() { return <i ref={this.mark} hidden />; }
}
