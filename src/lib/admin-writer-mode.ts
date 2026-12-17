import {
  ADMIN_WRITER_EMULATOR_DATABASE_ID,
  ADMIN_WRITER_EMULATOR_PROJECT_ID,
  isAdminWriterEmulatorMode,
} from './firebase-runtime';

export { isAdminWriterEmulatorMode };

export function assertAdminWriterEmulatorMode() {
  if (!isAdminWriterEmulatorMode) {
    throw new Error(
      `Firebase SDK Writer is disabled outside the isolated emulator project ${ADMIN_WRITER_EMULATOR_PROJECT_ID}/${ADMIN_WRITER_EMULATOR_DATABASE_ID}.`,
    );
  }
}
