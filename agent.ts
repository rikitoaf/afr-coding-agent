import { OpenAI } from 'openai';
import { Project } from 'ts-morph';
import * as fs from 'fs';
import * as path from 'path';
import inquirer from 'inquirer';
import yaml from 'yaml';
import chalk from 'chalk';

console.log(chalk.cyan("======================================="));
console.log(chalk.cyan("🤖 Starting Qwen-MTP Agent Orchestrator"));
console.log(chalk.cyan("=======================================\n"));

const ai = new OpenAI({
  baseURL: 'http://127.0.0.1:8080/v1',
  apiKey: 'local-mtp',
});

const TARGET_REPO = process.argv[2] || process.cwd();
const STATE_FILE = path.join(TARGET_REPO, '.agent_state.yml');

console.log(chalk.dim(`📂 Target Repo: ${TARGET_REPO}`));

async function queryLLM(prompt: string, systemPrompt: string, temperature: number): Promise<string> {
  try {
    const response = await ai.chat.completions.create({
      model: 'unsloth/Qwen3.6-27B-MTP-GGUF',
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt }
      ],
      temperature: temperature,
    });
    return response.choices[0].message.content || "";
  } catch (error: any) {
    console.error(chalk.bold.red(`\n🚨 Connection to llama.cpp failed!`));
    console.error(chalk.red(`Error: ${error.message}`));
    console.error(chalk.yellow(`\nEnsure your local llama-server is running at http://127.0.0.1:8080`));
    process.exit(1);
  }
}

function loadState() {
  if (fs.existsSync(STATE_FILE)) {
    console.log(chalk.blue(`[State] Loaded existing state file.`));
    try {
      return yaml.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    } catch (e) {
      console.log(chalk.yellow(`[State Warning] Stale state file corrupted. Overwriting.`));
    }
  }
  console.log(chalk.blue(`[State] No state file found. Starting fresh.`));
  return { objective: "", status: "idle", discovered_files: [], completed_steps: [], plan: "" };
}

function saveState(state: any) {
  fs.writeFileSync(STATE_FILE, yaml.stringify(state));
  console.log(chalk.dim(`[State] Saved state to .agent_state.yml`));
}

function extractFileSignatures(filePath: string): string {
  const fullPath = path.join(TARGET_REPO, filePath);
  if (!fs.existsSync(fullPath)) {
    return `--- FILE MISSING (WILL BE CREATED): ${filePath} ---\n`;
  }

  const ext = path.extname(filePath).toLowerCase();

  if (!['.ts', '.tsx', '.js', '.jsx'].includes(ext)) {
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      const lines = content.split('\n');
      return `--- PREVIEW FOR ${filePath} ---\n${lines.slice(0, 50).join('\n')}\n${lines.length > 50 ? '... [truncated] ...' : ''}\n`;
    } catch (e) {
      return `--- READ ERROR FOR ${filePath} ---\n`;
    }
  }

  try {
    const project = new Project();
    project.addSourceFileAtPath(fullPath);
    const sourceFile = project.getSourceFileOrThrow(fullPath);

    let signatures = `--- AST STRUCTURE FOR ${filePath} ---\n`;
    sourceFile.getFunctions().forEach(f => {
      signatures += `Function: ${f.getName() || 'anonymous'} - Params: ${f.getParameters().map(p => p.getText()).join(', ')} - Returns: ${f.getReturnType().getText()}\n`;
    });
    sourceFile.getClasses().forEach(c => {
      signatures += `Class: ${c.getName() || 'AnonymousClass'}\n`;
      c.getMethods().forEach(m => {
        signatures += `  Method: ${m.getName()}(...) => ${m.getReturnType().getText()}\n`;
      });
    });
    return signatures;
  } catch (error: any) {
    try {
      const content = fs.readFileSync(fullPath, 'utf8');
      return `--- PLAIN-TEXT PREVIEW FOR ${filePath} ---\n${content.slice(0, 1500)}\n`;
    } catch {
      return `--- AST PARSE FAILED FOR ${filePath} ---\n`;
    }
  }
}

// Extract raw text from markdown code fences
function extractRawCode(llmOutput: string): string {
  const match = llmOutput.match(/```(?:javascript|typescript|js|ts|json|css|markdown|html)?([\s\S]*?)```/);
  if (match) {
    return match[1].trim();
  }
  return llmOutput.trim();
}

// Native Search-and-Replace block parser
function applySearchReplace(filePath: string, llmOutput: string): boolean {
  const fullPath = path.join(TARGET_REPO, filePath);
  if (!fs.existsSync(fullPath)) {
    console.log(chalk.red(`\n[!] File modification failed: ${filePath} does not exist.`));
    return false;
  }

  let fileContent = fs.readFileSync(fullPath, 'utf8');
  fileContent = fileContent.replace(/\r\n/g, '\n');
  const normalizedOutput = llmOutput.replace(/\r\n/g, '\n');

  const blockRegex = /<<<<\s*SEARCH\s*\n([\s\S]*?)\n====\s*\n([\s\S]*?)\n>>>>\s*REPLACE/g;
  let match;
  let changesMade = false;

  while ((match = blockRegex.exec(normalizedOutput)) !== null) {
    const searchBlock = match[1];
    const replaceBlock = match[2];

    if (fileContent.includes(searchBlock)) {
      fileContent = fileContent.replace(searchBlock, replaceBlock);
      changesMade = true;
    } else {
      const trimmedSearch = searchBlock.trim();
      if (fileContent.includes(trimmedSearch)) {
        fileContent = fileContent.replace(trimmedSearch, replaceBlock.trim());
        changesMade = true;
      } else {
        console.log(chalk.red(`\n[!] Code Application Failed: Match not found in ${filePath} for segment:`));
        console.log(chalk.yellow(searchBlock));
      }
    }
  }

  if (changesMade) {
    fs.writeFileSync(fullPath, fileContent, 'utf8');
    return true;
  }
  return false;
}

function parseJSONList(rawText: string): string[] {
  let cleaned = rawText.trim();
  const markdownBlockMatch = cleaned.match(/```(?:json)?([\s\S]*?)```/);
  if (markdownBlockMatch) {
    cleaned = markdownBlockMatch[1].trim();
  }

  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.files)) return parsed.files;
  } catch {
    const arrayRegexMatch = cleaned.match(/\[\s*[\s\S]*?\s*\]/);
    if (arrayRegexMatch) {
      try {
        return JSON.parse(arrayRegexMatch[0]);
      } catch {}
    }
  }

  const linePattern = /"([^"]+\.[a-zA-Z0-9]+)"|'([^']+\.[a-zA-Z0-9]+)'/g;
  let match;
  const paths: string[] = [];
  while ((match = linePattern.exec(cleaned)) !== null) {
    paths.push(match[1] || match[2]);
  }
  return [...new Set(paths)];
}

async function runMapper(objective: string, state: any) {
  console.log(chalk.yellow(`\n>> [Phase 1] Mapping codebase dependencies...`));
  console.log(chalk.yellow(`>> Sending Mapper prompt to llama.cpp...`));

  const prompt = `You are a Codebase Mapper. 
  Objective: ${objective}
  State: ${yaml.stringify(state)}
  Analyze the workspace and decide which file paths we need to inspect or edit.
  You MUST return ONLY a JSON array of strings representing paths relative to target repository root.
  Example output: ["src/index.js", "package.json"]`;

  const system = "You are a deterministic system utility that outputs JSON arrays. Do not write conversational prefaces.";
  const rawResponse = await queryLLM(prompt, system, 0.1);

  console.log(chalk.green(`>> Received response from llama.cpp!`));
  const files = parseJSONList(rawResponse);

  if (files.length === 0) {
    console.log(chalk.yellow(`>> Warning: Mapper found no targeted files. Defaulting to objective mapping context.`));
  }

  console.log(chalk.cyan(`>> Target Files Selected: \n`), files);

  state.discovered_files = files.map((f: string) => ({ path: f, reason: "Identified for review" }));
  state.status = "planning";
  saveState(state);
}

async function runPlanner(state: any) {
  console.log(chalk.yellow(`\n>> [Phase 2] Drafting architecture plan...`));

  let astContext = "";
  for (const file of state.discovered_files) {
    astContext += extractFileSignatures(file.path) + "\n";
  }

  const prompt = `You are an Architecture Planner.
  AST Context:\n${astContext}
  Objective: ${state.objective}
  Create a step-by-step technical plan to achieve the objective. Be concise, target specific structures, and declare structural changes.`;

  const system = "You are an analytical software architect. Provide clear logical execution milestones.";
  console.log(chalk.yellow(`>> Sending Planner prompt to llama.cpp...`));

  const rawResponse = await queryLLM(prompt, system, 0.3);

  console.log(chalk.green(`>> Plan generated successfully.`));
  state.plan = rawResponse;
  state.status = "coding";
  saveState(state);
}

// Sophisticated code generator that bifurcates new vs existing files
async function runCoder(state: any, fileToEdit: string, isNewFile: boolean): Promise<string> {
  const fullPath = path.join(TARGET_REPO, fileToEdit);
  let fileContent = "";

  if (!isNewFile) {
    try {
      fileContent = fs.readFileSync(fullPath, 'utf8');
    } catch {
      isNewFile = true;
    }
  }

  let prompt = "";
  let system = "";

  if (isNewFile) {
    console.log(chalk.yellow(`\n>> [Phase 3] Designing BRAND NEW file: ${fileToEdit}`));
    prompt = `You are designing a BRAND NEW file: ${fileToEdit}.
    Objective: ${state.objective}
    Plan: ${state.plan}
    
    Generate the complete, fully implemented code for this file. 
    Do NOT use SEARCH/REPLACE blocks. Wrap your output in a clean markdown code block.`;

    system = "You are an expert coder writing fresh source modules. Output raw code wrapped in markdown blocks. No explanations.";
  } else {
    console.log(chalk.yellow(`\n>> [Phase 3] Generating diff edits for: ${fileToEdit}`));
    prompt = `You are modifying an existing file: ${fileToEdit}.
    Plan: ${state.plan}
    File Content:\n${fileContent}\n
    
    Output your edits strictly using the SEARCH/REPLACE format. Match indentation exactly.
    <<<< SEARCH
    [exact code to replace]
    ====
    [new code]
    >>>> REPLACE`;

    system = "You write precise source edits using SEARCH/REPLACE segments. Do not explain changes.";
  }

  console.log(chalk.yellow(`>> Sending Code generation prompt to llama.cpp...`));
  return await queryLLM(prompt, system, 0.2);
}

async function main() {
  let state = loadState();

  while (true) {
    if (state.status === "idle") {
      const answers = await inquirer.prompt([{
        name: 'objective',
        message: chalk.magenta('What do you want to build? -> ')
      }]);

      if (!answers.objective || answers.objective.trim() === "") {
        console.log(chalk.gray("Exiting loop. Ready for next task."));
        break;
      }

      state.objective = answers.objective;
      state.status = "mapping";
      saveState(state);
    }

    if (state.status === "mapping") {
      await runMapper(state.objective, state);
    }

    if (state.status === "planning") {
      await runPlanner(state);
    }

    if (state.status === "coding") {
      for (const file of state.discovered_files) {
        const fullPath = path.join(TARGET_REPO, file.path);
        const isNewFile = !fs.existsSync(fullPath) || fs.readFileSync(fullPath, 'utf8').trim() === "";

        const changes = await runCoder(state, file.path, isNewFile);
        console.log(chalk.cyan(`\nProposed changes for ${file.path}:\n`), changes);

        const approval = await inquirer.prompt([
          { type: 'confirm', name: 'apply', message: chalk.magenta(`Apply these changes to ${file.path}?`), default: false }
        ]);

        if (approval.apply && changes) {
          let success = false;

          if (isNewFile) {
            // Write whole files
            try {
              const dir = path.dirname(fullPath);
              if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

              const rawCode = extractRawCode(changes);
              fs.writeFileSync(fullPath, rawCode, 'utf8');
              success = true;
            } catch (e: any) {
              console.log(chalk.red(`Failed to write file: ${e.message}`));
            }
          } else {
            // Apply diffs
            success = applySearchReplace(file.path, changes);
          }

          if (success) {
            console.log(chalk.green(`✔ Changes physically written to ${file.path}`));
            state.completed_steps.push(`Edited ${file.path}`);
          } else {
            console.log(chalk.red(`✖ File write or replacement failed for ${file.path}`));
          }
        }
      }

      state.status = "idle";
      saveState(state);
      console.log(chalk.green("\n🎉 All tasks processed. Returning to IDLE."));
    }

    if (state.status !== "idle" && state.status !== "mapping" && state.status !== "planning" && state.status !== "coding") {
      console.log(chalk.red("Unknown state detected. Resetting loop to idle."));
      state.status = "idle";
      saveState(state);
      break;
    }
  }
}

main().catch((error) => {
  console.error(chalk.bgRed.white("\n🚨 FATAL ERROR CRASH: "), error);
  process.exit(1);
});