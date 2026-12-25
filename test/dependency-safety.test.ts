import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { assertNoVulnerableNativeBinding } from '../server/dependency-safety.ts';

test('protected deployment can verify the installed optional native binding is absent', () => {
  assert.doesNotThrow(() => assertNoVulnerableNativeBinding());
});

test('native binding detection checks resolution without loading the binary', () => {
  const root=mkdtempSync(path.join(tmpdir(),'pump-dependency-safety-'));
  try {
    assert.doesNotThrow(()=>assertNoVulnerableNativeBinding(root));
    mkdirSync(path.join(root,'build','Release'),{recursive:true});
    writeFileSync(path.join(root,'build','Release','bigint_buffer.node'),'fixture, not a native binary');
    assert.throws(()=>assertNoVulnerableNativeBinding(root),/Unsafe optional bigint-buffer native binding/);
  } finally {rmSync(root,{recursive:true,force:true});}
});
