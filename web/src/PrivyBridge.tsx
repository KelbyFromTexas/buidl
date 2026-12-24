// Loaded with React.lazy, only when wallet sign-in is configured and asked for.
import { PrivyProvider, useLogin, usePrivy } from '@privy-io/react-auth';
import { useSignMessage, useSignTransaction, useWallets } from '@privy-io/react-auth/solana';
import { useEffect, useRef } from 'react';
import { auth, privyClosed, privyConnected, privySignedOut } from './auth.ts';
import { setPrivySigner } from './wallet.ts';

function Bridge() {
  const { ready, authenticated, user, logout, getAccessToken } = usePrivy();
  const { login } = useLogin({ onError: (code) => privyClosed(code !== 'exited_auth_flow' && code !== 'oauth_user_denied') });
  const { privyLogin } = auth.use();
  const asked = useRef(0);
  const latest = useRef({ logout, getAccessToken });
  latest.current = { logout, getAccessToken };
  const id = user?.id;

  useEffect(() => {
    if (!ready) return;
    if (authenticated && id) {
      asked.current = privyLogin;
      void privyConnected({
        getToken: () => latest.current.getAccessToken(),
        logout: () => latest.current.logout(),
      });
      return;
    }
    privySignedOut();
    if (privyLogin > asked.current) {
      asked.current = privyLogin;
      login();
    }
    // `login` changes identity between renders; the counter is what triggers it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, authenticated, id, privyLogin]);

  // the wallet Privy keeps for the player, offered next to the browser's own
  const { wallets } = useWallets();
  const { signMessage } = useSignMessage();
  const { signTransaction } = useSignTransaction();
  const held = useRef({ wallets, signMessage, signTransaction });
  held.current = { wallets, signMessage, signTransaction };
  const address = wallets[0]?.address;
  useEffect(() => {
    if (!address) return setPrivySigner(null);
    const mine = (a: string) => {
      const w = held.current.wallets.find((x) => x.address === a);
      if (!w) throw new Error('That wallet is gone. Connect again.');
      return w;
    };
    // our own window has just shown what this is, so Privy's does not show it again
    const options = { uiOptions: { showWalletUIs: false } };
    setPrivySigner({
      name: 'BUIDL wallet',
      connect: async () => address,
      signMessage: async (a, message) => (await held.current.signMessage({ message, wallet: mine(a), options })).signature,
      signTransaction: async (a, transaction, network) => (await held.current.signTransaction({ transaction, wallet: mine(a), chain: `solana:${network}` as 'solana:devnet', options })).signedTransaction,
    });
    return () => setPrivySigner(null);
  }, [address]);
  return null;
}

export default function PrivyBridge({ appId }: { appId: string }) {
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ['google', 'email'],
        appearance: { theme: 'dark', accentColor: '#f2b84b', walletChainType: 'solana-only' },
        embeddedWallets: { solana: { createOnLogin: 'users-without-wallets' } },
      }}
    >
      <Bridge />
    </PrivyProvider>
  );
}
