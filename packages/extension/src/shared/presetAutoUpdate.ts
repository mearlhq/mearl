export const PRESET_AUTO_UPDATE_KEY = 'presetAutoUpdate';
export const PENDING_DEFAULT_PRESET_KEY = 'pendingDefaultPresetInstall';
export const PRESET_MANAGEMENT_ACTION = 'mearlPresetManagement';

export type PendingDefaultPresetStatus =
  | 'pending'
  | 'permission-required'
  | 'waiting-native'
  | 'failed';

export interface PendingDefaultPresetInstall {
  guide: string;
  presetId?: string;
  presetSource?: string;
  createdAt: number;
  updatedAt: number;
  attempts: number;
  status: PendingDefaultPresetStatus;
  lastError?: string;
}

export interface InstalledPreset {
  id: string;
  version?: string;
  source?: string;
  browserRevision: string | null;
  nativeRevision?: string;
}
export interface PresetAutoUpdateResult {
  status:
    | 'skipped'
    | 'current'
    | 'updated'
    | 'permission-required'
    | 'waiting-native'
    | 'untrusted'
    | 'failed';
  id?: string;
  source?: string;
  origins?: string[];
  error?: string;
}
export interface PresetAutoUpdateState extends PresetAutoUpdateResult {
  checkedAt: number;
  nextCheckAt: number;
}
