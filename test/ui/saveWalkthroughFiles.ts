import { fireEvent, screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { expect } from 'vitest';
import { importMessages as words } from '../../src/ui/library/importMessages';
import { tabToField } from '../routeScreen';

/** OS のファイル選択だけを代替し、入力欄の起動はキーボードに任せる。 */
export async function selectFile(user: UserEvent, file: File) {
  const input = await screen.findByLabelText(words.file);
  await tabToField(user, words.file);
  expect(input).toHaveFocus();
  input.addEventListener('fileDialog', () => {
    fireEvent.change(input, { target: { files: [file] } });
  }, { once: true });
  await user.keyboard('{Enter}');
  return input;
}
