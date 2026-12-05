import {executeRegisteredTask} from "./capability-registry.mjs";
export async function executeJob(task,provider,options){return executeRegisteredTask(task,provider,options);}
