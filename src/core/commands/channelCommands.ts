import type { AlphaChannel, ChannelOptions } from '../channels';
import { canvasBytes, type Command } from '../History';
import type { ImageDocument } from '../ImageDocument';

/** Přidání alfa kanálu (nový, duplikát, uložený výběr, rychlá maska). */
export class AddChannelCommand implements Command {
  constructor(
    private readonly doc: ImageDocument,
    private readonly channel: AlphaChannel,
    private readonly index: number,
    readonly label: string,
  ) {}

  get bytes(): number {
    return canvasBytes(this.channel.data);
  }

  do(): void {
    this.doc.insertChannel(this.channel, this.index);
  }

  undo(): void {
    this.doc.removeChannel(this.channel.id);
  }
}

/** Smazání alfa kanálu (i ukončení rychlé masky). */
export class RemoveChannelCommand implements Command {
  private removed: { channel: AlphaChannel; index: number } | null = null;

  constructor(
    private readonly doc: ImageDocument,
    private readonly id: string,
    readonly label: string,
  ) {}

  get bytes(): number {
    return canvasBytes(this.removed?.channel.data ?? null);
  }

  do(): void {
    this.removed = this.doc.removeChannel(this.id);
  }

  undo(): void {
    if (this.removed) this.doc.insertChannel(this.removed.channel, this.removed.index);
  }
}

export type ChannelProps = Partial<ChannelOptions & { name: string }>;

/** Změna názvu a voleb kanálu (Možnosti kanálu). */
export class ChannelPropsCommand implements Command {
  constructor(
    private readonly doc: ImageDocument,
    private readonly id: string,
    private readonly before: ChannelProps,
    private readonly after: ChannelProps,
    readonly label: string,
  ) {}

  private apply(props: ChannelProps): void {
    const ch = this.doc.getChannel(this.id);
    if (!ch) return;
    Object.assign(ch, props);
    this.doc.notifyChannels();
  }

  do(): void {
    this.apply(this.after);
  }

  undo(): void {
    this.apply(this.before);
  }
}
