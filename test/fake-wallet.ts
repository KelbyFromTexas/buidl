// a browser wallet that says yes to everything; the key is made for this test
export function fakeWallet({ jwk, address, raw }: { jwk: JsonWebKey; address: string; raw: number[] }) {
  const key = crypto.subtle.importKey('jwk', jwk, 'Ed25519', false, ['sign']);
  const sign = async (m: Uint8Array) => new Uint8Array(await crypto.subtle.sign('Ed25519', await key, m as BufferSource));
  const account = { address, publicKey: new Uint8Array(raw), chains: ['solana:localnet'], features: [] };
  const wallet = {
    version: '1.0.0', name: 'Test wallet', icon: 'data:image/svg+xml;base64,PHN2Zy8+', chains: ['solana:localnet'], accounts: [] as object[],
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => { wallet.accounts = [account]; return { accounts: [account] }; } },
      'solana:signMessage': { version: '1.0.0', signMessage: async (i: any) => [{ signedMessage: i.message, signature: await sign(i.message) }] },
      'solana:signTransaction': {
        version: '1.0.0',
        signTransaction: async ({ transaction }: { transaction: Uint8Array }) => {
          const tx = transaction.slice(), n = tx[0]!, m = tx.subarray(1 + 64 * n);
          let at = 0;
          while (!raw.every((b, i) => m[5 + at * 32 + i] === b)) at++; // the keys start after the version, the header and their count
          if ((globalThis as any).tamper) m[m.length - 3]! ^= 1;
          tx.set(await sign(m), 1 + 64 * at);
          return [{ signedTransaction: tx }];
        },
      },
    },
  };
  const register = (api: any) => api.register(wallet);
  addEventListener('wallet-standard:app-ready', (e: any) => register(e.detail));
  dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register }));
}
