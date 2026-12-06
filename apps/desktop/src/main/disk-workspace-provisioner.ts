import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { VillagerId } from '@agent-village/protocol';
import type { WorkspaceProvisioner } from '../core/ports.js';
import { safeSegment } from './json-file-village-store.js';

/** Creates `<dataDir>/villagers/<id>/workspace`, the folder a villager's agent works in. */
export class DiskWorkspaceProvisioner implements WorkspaceProvisioner {
  constructor(private readonly dataDir: string) {}

  async provision(villagerId: VillagerId): Promise<string> {
    const dir = join(this.dataDir, 'villagers', safeSegment(villagerId), 'workspace');
    await mkdir(dir, { recursive: true });
    return dir;
  }
}
