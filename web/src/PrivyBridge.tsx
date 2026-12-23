// Loaded with React.lazy, only when wallet sign-in is configured and asked for.
import { PrivyProvider, usePrivy } from '@privy-io/react-auth';
import { useEffect, useRef } from 'react';
import { auth, privyConnected, privySignedOut } from './auth.ts';

function Bridge() {
  const { ready, authenticated, user, login, logout, getAccessToken } = usePrivy();
  const { privyLogin } = auth.use();
  const asked = useRef(0);
  const latest = useRef({ logout, getAccessToken });
  latest.current = { logout, getAccessToken };
  const id = user?.id;

  useEffect(() => {
    if (!ready) return;
    if (authenticated && id) {
      asked.current = privyLogin;
      privyConnected(id, {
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
  return null;
}

export default function PrivyBridge({ appId }: { appId: string }) {
  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ['email'],
        appearance: { theme: 'dark', accentColor: '#f2b84b', walletChainType: 'solana-only' },
        embeddedWallets: { solana: { createOnLogin: 'users-without-wallets' } },
      }}
    >
      <Bridge />
    </PrivyProvider>
  );
}
