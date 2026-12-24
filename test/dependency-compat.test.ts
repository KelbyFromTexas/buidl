// Exercise the changed dependency interfaces offline. These are compatibility
// checks, not a certification of an actual hosted login or on-chain settlement.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);

test('updated Solana JSON-RPC client, transaction signing, and Anchor TOML parser work locally', async t => {
  const {Connection,PublicKey,Transaction,Keypair,SystemProgram}=require('@solana/web3.js');
  const owner=Keypair.generate(),dest=Keypair.generate();
  const tx=new Transaction({feePayer:owner.publicKey,recentBlockhash:PublicKey.default.toBase58()})
    .add(SystemProgram.transfer({fromPubkey:owner.publicKey,toPubkey:dest.publicKey,lamports:1}));
  tx.sign(owner);
  assert.ok(tx.verifySignatures());
  assert.ok(Transaction.from(tx.serialize()).verifySignatures());
  // Anchor's workspace loader passes a Buffer to parse, not a decoded string.
  const anchorRequire=createRequire(require.resolve('@coral-xyz/anchor'));
  const toml=anchorRequire('toml');
  assert.equal(toml.parse(Buffer.from('[provider]\ncluster = "localnet"')).provider.cluster,'localnet');
  const rpc=createServer(async (req,res)=>{
    const chunks=[];for await(const part of req)chunks.push(part);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    res.setHeader('content-type','application/json');
    assert.equal(body.method,'getVersion');
    res.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:{'solana-core':'2.2.0','feature-set':1}}));
  });
  await new Promise<void>(r=>rpc.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise<void>(r=>rpc.close(()=>r())));
  const connection=new Connection('http://127.0.0.1:'+(rpc.address() as AddressInfo).port);
  assert.equal((await connection.getVersion())['solana-core'],'2.2.0');
});

test('updated wallet validation and viem RPC client work without a real account or external network',async t=>{
  // The forced zod major is scoped to the wallet schema consumer. Exercise
  // the actual installed schema definitions, including a two-argument record.
  const entry=fileURLToPath(import.meta.resolve('@reown/appkit-wallet'));
  const schema=await import(pathToFileURL(path.join(path.dirname(entry),'..','src','W3mFrameSchema.js')).href);
  assert.equal(schema.AppConnectEmailRequest.safeParse({email:'dev@example.test'}).success,true);
  assert.equal(schema.AppConnectEmailRequest.safeParse({email:'broken'}).success,false);
  assert.equal(schema.AppSyncThemeRequest.safeParse({themeMode:'dark',themeVariables:{'--accent':'#555'}}).success,true);
  assert.equal(schema.AppSyncThemeRequest.safeParse({themeMode:'dark',themeVariables:{'--accent':[]}}).success,false);
  const {createPublicClient,http}=await import('viem');
  const rpc=createServer(async(req,res)=>{
    const chunks=[];for await(const part of req)chunks.push(part);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    assert.equal(body.method,'eth_chainId');
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({jsonrpc:'2.0',id:body.id,result:'0x539'}));
  });
  await new Promise<void>(r=>rpc.listen(0,'127.0.0.1',r));
  t.after(()=>new Promise<void>(r=>rpc.close(()=>r())));
  const client=createPublicClient({transport:http('http://127.0.0.1:'+(rpc.address() as AddressInfo).port)});
  assert.equal(await client.getChainId(),1337);
});
