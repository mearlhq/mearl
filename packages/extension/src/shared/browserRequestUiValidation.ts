import { BundleError, type SelectedRequestUi } from '@mearl/preset/bundles';
import { EXTERNAL_SERVICE_KEYS } from './externalServices';

/** Ensures request detail sections do not claim unrelated built-in service setting keys. */
export function validateRequestUiSetting(selected: SelectedRequestUi): SelectedRequestUi {
  for (const section of selected.detailSections) {
    if (
      section.settingRef &&
      EXTERNAL_SERVICE_KEYS.some(
        key => key !== 'requestMetadataEnabled' && key === section.settingRef,
      )
    ) {
      throw new BundleError('BUNDLE_INVALID', 'The request UI setting belongs to another service');
    }
  }
  return selected;
}
