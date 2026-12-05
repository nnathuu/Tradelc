const hre = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  const { ethers } = hre;
  const [deployer] = await ethers.getSigners();
  console.log("Deployer:", deployer.address);

  const token = await ethers.deployContract("TestUSD");
  await token.waitForDeployment();
  const tokenAddr = await token.getAddress();

  const lc = await ethers.deployContract("LetterOfCredit", [tokenAddr, 3 * 24 * 3600]);
  await lc.waitForDeployment();
  const lcAddr = await lc.getAddress();
  const deployReceipt = await lc.deploymentTransaction().wait();

  const log = {
    network: "sepolia",
    token: { address: tokenAddr, deployTx: token.deploymentTransaction().hash },
    letterOfCredit: { address: lcAddr, deployTx: lc.deploymentTransaction().hash, block: deployReceipt.blockNumber },
    roleGrants: [],
  };

  const roles = {
    IMPORTER_ROLE: process.env.IMPORTER_ADDR,
    EXPORTER_ROLE: process.env.EXPORTER_ADDR,
    ISSUING_BANK_ROLE: process.env.ISSUING_BANK_ADDR,
    ADVISING_BANK_ROLE: process.env.ADVISING_BANK_ADDR,
  };
  for (const [name, addr] of Object.entries(roles)) {
    if (!addr) continue;
    const tx = await lc.grantRole(await lc[name](), addr);
    await tx.wait();
    log.roleGrants.push({ role: name, account: addr, tx: tx.hash });
    console.log("grantRole", name, addr, tx.hash);
  }

  // Cấp sẵn token test cho Importer
  if (process.env.IMPORTER_ADDR) {
    const tx = await token.mint(process.env.IMPORTER_ADDR, 100000n * 10n ** 6n);
    await tx.wait();
    log.mintToImporter = tx.hash;
  }

  // Xuất ABI + địa chỉ cho frontend
  const out = {
    chainId: 11155111,
    deployBlock: deployReceipt.blockNumber,
    lc: { address: lcAddr, abi: hre.artifacts.readArtifactSync("LetterOfCredit").abi },
    token: { address: tokenAddr, abi: hre.artifacts.readArtifactSync("TestUSD").abi },
  };
  const dir = path.join(__dirname, "../frontend/src/contracts");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "contracts.json"), JSON.stringify(out, null, 2));
  fs.writeFileSync(path.join(__dirname, "../deployment-log.json"), JSON.stringify(log, null, 2));

  console.log("\nTestUSD:", `https://sepolia.etherscan.io/address/${tokenAddr}`);
  console.log("LetterOfCredit:", `https://sepolia.etherscan.io/address/${lcAddr}`);
}

main().catch((e) => { console.error(e); process.exit(1); });