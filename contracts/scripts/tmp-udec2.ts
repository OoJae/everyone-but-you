import hre from "hardhat";

async function main() {
  const { fhevm, ethers } = hre;
  await fhevm.initializeCLIApi();
  const player = new ethers.Wallet(process.env.GUEST_KEY!, ethers.provider);
  const night = "0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A";
  const handles = [
    "0x022a9ae86ca559f77de00a218953c1425d6eb0710fff0000000000aa36a70200",
    "0x0c641310beb68b2373decd24973d26b2545cd070edff0000000000aa36a70200",
  ];
  const { publicKey, privateKey } = fhevm.generateKeypair();
  const start = Math.floor(Date.now() / 1000);
  const eip712 = fhevm.createEIP712(publicKey, [night], start, 1);
  const signature = await player.signTypedData(eip712.domain, { UserDecryptRequestVerification: [...eip712.types.UserDecryptRequestVerification] }, eip712.message);
  const t = Date.now();
  const clear = await fhevm.userDecrypt(handles.map((handle) => ({ handle, contractAddress: night })), privateKey, publicKey, signature, [night], player.address, start, 1);
  console.log("decrypted", Object.values(clear).map(String).join(","), "in", ((Date.now() - t) / 1000).toFixed(1), "s");
}
main().catch((e) => { console.error("ERR", e.message); process.exit(1); });
