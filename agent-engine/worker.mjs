import {executeSecurityReport,SECURITY_TASK} from "./contract-security-report.mjs";
import {executeDailyVolumeReport,DAILY_VOLUME_TASK} from "./v4-daily-volume.mjs";
import {executeHolderSample,HOLDER_SAMPLE_TASK} from "./token-holder-sample.mjs";
import {executeV4VolumeReport,V4_VOLUME_TASK} from "./v4-swap-volume.mjs";
import {executeV4TokenReport,V4_TOKEN_TASK} from "./v4-token-resolver.mjs";
import {executeV4Report,V4_RESEARCH_TASK} from "./v4-pool-report.mjs";
import {executePoolReport,POOL_RESEARCH_TASK} from "./v2-pool-report.mjs";
import {executeTokenSupplyReport,TOKEN_RESEARCH_TASK} from "./token-supply-report.mjs";
import {executeWalletBalanceReport,WALLET_BALANCE_TASK} from "./wallet-balance-report.mjs";
import { createHash } from "node:crypto";
export async function executeJob(task, provider, options) {
 if(task?.type===SECURITY_TASK)return executeSecurityReport(task,provider);
 if(task?.type===DAILY_VOLUME_TASK)return executeDailyVolumeReport(task,provider,options);
 if(task?.type===HOLDER_SAMPLE_TASK)return executeHolderSample(task,provider);
 if(task?.type===V4_VOLUME_TASK)return executeV4VolumeReport(task,provider);
 if(task?.type===V4_TOKEN_TASK)return executeV4TokenReport(task,provider);
 if(task?.type===V4_RESEARCH_TASK)return executeV4Report(task,provider);
 if(task?.type===POOL_RESEARCH_TASK)return executePoolReport(task,provider,options);
 if(task?.type===TOKEN_RESEARCH_TASK)return executeTokenSupplyReport(task,provider);
 if(task?.type===WALLET_BALANCE_TASK)return executeWalletBalanceReport(task,provider);
 if (!task || task.type !== "chain_snapshot") throw new Error("Unsupported task");
 const network = await provider.getNetwork();
 if (network.chainId !== 99901n) throw new Error("Wrong chain");
 const block = await provider.getBlock("latest");
 if (!block || !block.hash) throw new Error("Block unavailable");
 const result = {type:"chain_snapshot",chainId:99901,blockNumber:block.number,blockHash:block.hash,timestamp:block.timestamp};
 return {result,digest:createHash("sha256").update(JSON.stringify(result)).digest("hex"),paymentAuthorized:false};
}
