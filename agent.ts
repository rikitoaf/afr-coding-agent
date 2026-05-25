import { OpenAI } from 'openai';
import { Project } from 'ts-morph';
import * as fs from 'fs';
import * as path from 'path';
import inquirer from 'inquirer';
import yaml from 'yaml';
import chalk from 'chalk';

console.log(chalk.bold.cyan("\n================================================="));
console.log(chalk.bold.cyan(" 🧠 QWEN-MTP ORCHESTRATOR | BLUEPRINT EDITION"));
console.log(chalk.bold.cyan("=================================================\n"));

// 1. ENVIRONMENT SETUP
const ai = new OpenAI({
  baseURL: 'http://127.0.0.1:8080/v1',
  apiKey: 'local-mtp',
});

const TARGET_REPO = process.argv[2] || process.cwd();
const STATE_FILE = path.join(TARGET_REPO, '.agent_state.yml');
const BLUEPRINTS_DIR = path.join(TARGET_REPO, '.agent_blueprints');

// Ensure blueprint directory exists
if (!fs.existsSync(BLUEPRINTS_DIR)) {
  fs.mkdirSync(BLUEPRINTS_DIR, { recursive: true });
}

console.log(chalk.dim(`📂 Target Repository: ${TARGET_REPO}`));
console.log(chalk.dim(`📄 Blueprint Directory: ${BLUEPRINTS_DIR}\n`));

// 2. CORE UTILITIES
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
    console.error(chalk.bgRed.white(`\n 🚨 CONNECTION ERROR `));
    console.error(chalk.red(`Ensure your local llama-server is running at http://127.0.0.1:8080`));
    console.error(chalk.dim(error.message));
    process.exit(1);
  }
}

function loadState() {
  if (fs.existsSync(STATE_FILE)) {
    try {
      const state = yaml.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      console.log(chalk.blue(`[State] Resuming from existing task...`));
      return state;
    } catch (e) {
      console.log(chalk.yellow(`[State] File corrupted. Starting fresh.`));
    }
  }
  return { objective: "", status: "idle", discovered_files: [], completed_steps: [], current_blueprint: "" };
}

function saveState(state: any) {
  fs.writeFileSync(STATE_FILE, yaml.stringify(state));
}

// 3. AST CODEBASE MAPPING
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

    // Extract Dependencies/Imports
    const imports = sourceFile.getImportDeclarations();
    if (imports.length > 0) {
      signatures += `Dependencies:\n`;
      imports.forEach(i => signatures += `  - imports from '${i.getModuleSpecifierValue()}'\n`);
    }

    // Extract Functions & Classes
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

function parseJSONList(rawText: string): string[] {
  let cleaned = rawText.trim();
  const markdownBlockMatch = cleaned.match(/```(?:json)?([\s\S]*?)```/);
  if (markdownBlockMatch) cleaned = markdownBlockMatch[1].trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.files)) return parsed.files;
  } catch {
    const arrayRegexMatch = cleaned.match(/\[\s*[\s\S]*?\s*\]/);
    if (arrayRegexMatch) {
      try { return JSON.parse(arrayRegexMatch[0]); } catch {}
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

// 4. BLUEPRINT EXECUTION PARSER
function executeBlueprint(blueprintPath: string, state: any): boolean {
  const blueprintContent = fs.readFileSync(blueprintPath, 'utf8').replace(/\r\n/g, '\n');
  let globalSuccess = true;

  console.log(chalk.magenta(`\n[Parsing Blueprint Instructions...]`));

  // 4a. Process BRAND NEW files
  const newFileRegex = /<<<<\s*NEW:\s*([^\n]+)\n([\s\S]*?)>>>>\s*NEW/g;
  let newMatch;
  while ((newMatch = newFileRegex.exec(blueprintContent)) !== null) {
    const filePath = newMatch[1].trim();
    const newCode = newMatch[2].trim();
    const fullPath = path.join(TARGET_REPO, filePath);

    try {
      const dir = path.dirname(fullPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(fullPath, newCode, 'utf8');
      console.log(chalk.green(`  ✔ Created: ${filePath}`));
      state.completed_steps.push(`Created ${filePath}`);
    } catch (e: any) {
      console.log(chalk.red(`  ✖ Failed to create ${filePath}: ${e.message}`));
      globalSuccess = false;
    }
  }

  // 4b. Process SEARCH/REPLACE on EXISTING files
  const replaceRegex = /<<<<\s*SEARCH:\s*([^\n]+)\n([\s\S]*?)\n====\s*\n([\s\S]*?)\n>>>>\s*REPLACE/g;
  let match;
  while ((match = replaceRegex.exec(blueprintContent)) !== null) {
    const filePath = match[1].trim();
    const searchBlock = match[2];
    const replaceBlock = match[3];
    const fullPath = path.join(TARGET_REPO, filePath);

    if (!fs.existsSync(fullPath)) {
      console.log(chalk.red(`  ✖ File not found for edit: ${filePath}`));
      globalSuccess = false;
      continue;
    }

    let fileContent = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');

    if (fileContent.includes(searchBlock)) {
      fileContent = fileContent.replace(searchBlock, replaceBlock);
    } else if (fileContent.includes(searchBlock.trim())) {
      fileContent = fileContent.replace(searchBlock.trim(), replaceBlock.trim());
    } else {
      console.log(chalk.red(`  ✖ Edit rejected: Search block not found in ${filePath}`));
      globalSuccess = false;
      continue;
    }

    fs.writeFileSync(fullPath, fileContent, 'utf8');
    console.log(chalk.green(`  ✔ Updated: ${filePath}`));
    state.completed_steps.push(`Edited ${filePath}`);
  }

  return globalSuccess;
}

// 5. AGENT PHASES
async function runMapper(objective: string, state: any) {
  console.log(chalk.bgBlue.white.bold(`\n PHASE 1: MAPPING `));
  console.log(chalk.dim(`Asking LLM to identify relevant files for the task...`));

  const prompt = `You are a Codebase Mapper. 
  Objective: ${objective}
  Analyze the workspace and decide which file paths we need to inspect or edit.
  You MUST return ONLY a JSON array of strings representing paths relative to target repository root.
  Example output: ["src/index.js", "package.json"]`;

  const rawResponse = await queryLLM(prompt, "You are a deterministic utility. Return ONLY a JSON array.", 0.1);
  const files = parseJSONList(rawResponse);

  if (files.length === 0) {
    console.log(chalk.yellow(`⚠ No specific files mapped. Defaulting to general objective.`));
  } else {
    console.log(chalk.cyan(`Files Selected:`), files);
  }

  state.discovered_files = files.map((f: string) => ({ path: f }));
  state.status = "drafting_blueprint";
  saveState(state);
}

async function draftBlueprint(state: any, feedback: string = "") {
  console.log(chalk.bgBlue.white.bold(`\n PHASE 2: BLUEPRINT DRAFTING `));
  console.log(chalk.dim(`Reading AST contexts and generating plan...`));

  let context = "";
  for (const file of state.discovered_files) {
    const fullPath = path.join(TARGET_REPO, file.path);
    const isNewFile = !fs.existsSync(fullPath) || fs.readFileSync(fullPath, 'utf8').trim() === "";
    context += isNewFile ? `--- FILE: ${file.path} (WILL BE CREATED) ---\n` : `--- FILE: ${file.path} ---\n${fs.readFileSync(fullPath, 'utf8')}\n`;
  }

  let prompt = `You are an Expert Agent Architect. 
  Objective: ${state.objective}
  Context:\n${context}\n`;

  if (feedback) {
    console.log(chalk.yellow(`Incorporating User Feedback...`));
    prompt += `\nUSER FEEDBACK ON PREVIOUS BLUEPRINT: ${feedback}\nPlease rewrite the plan and code blocks to incorporate these edits exactly.`;
  } else {
    prompt += `Write a complete Markdown document containing your step-by-step logic, followed by the code changes.
  
  For EXISTING files, use EXACTLY:
  <<<< SEARCH: path/to/existing_file.ext
  [exact old code to replace]
  ====
  [new code]
  >>>> REPLACE

  For BRAND NEW files, use EXACTLY:
  <<<< NEW: path/to/new_file.ext
  [entire code for the new file]
  >>>> NEW`;
  }

  const rawResponse = await queryLLM(prompt, "You are a master engineer. Output logic and precise code edits in a Markdown blueprint.", 0.2);

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const blueprintPath = path.join(BLUEPRINTS_DIR, `blueprint_${timestamp}.md`);
  fs.writeFileSync(blueprintPath, rawResponse, 'utf8');

  console.log(chalk.green(`✔ Blueprint saved to: ${blueprintPath}`));
  state.current_blueprint = blueprintPath;
  state.status = "reviewing_blueprint";
  saveState(state);
}

// 6. ORCHESTRATION LOOP
async function main() {
  let state = loadState();

  while (true) {
    // ---- IDLE STATE ----
    if (state.status === "idle") {
      console.log("\n-------------------------------------------------");
      const answers = await inquirer.prompt([{
        name: 'objective',
        message: chalk.magenta.bold('What do you want to build? (Leave blank to exit) -> ')
      }]);

      if (!answers.objective || answers.objective.trim() === "") break;

      state.objective = answers.objective;
      state.status = "mapping";
      saveState(state);
    }

    // ---- MAPPING STATE ----
    if (state.status === "mapping") {
      await runMapper(state.objective, state);
    }

    // ---- DRAFTING STATE ----
    if (state.status === "drafting_blueprint" || state.status === "planning") {
      await draftBlueprint(state);
    }

    // ---- REVIEW & EXECUTION STATE ----
    if (state.status === "reviewing_blueprint") {
      console.log(chalk.bgMagenta.white.bold(`\n ACTION REQUIRED: REVIEW BLUEPRINT `));
      console.log(chalk.cyan(`📄 File: ${state.current_blueprint}`));
      console.log(chalk.dim(`(Open this file in your editor. You can edit the code inside it, or write feedback anywhere in the document before returning here.)\n`));

      // Replaced 'list' with foolproof 'input' to avoid terminal arrow-key bugs
      const { action } = await inquirer.prompt([{
        type: 'input',
        name: 'action',
        message: chalk.magenta('Type (y) to Execute, (r) to Revise, or (n) to Abort: ')
      }]);

      const choice = action.toLowerCase().trim();

      if (choice === 'y' || choice === 'yes' || choice === 'execute') {
        console.log(chalk.bgGreen.black.bold(`\n EXECUTING CHANGES `));
        const success = executeBlueprint(state.current_blueprint, state);

        if (success) console.log(chalk.green.bold("\n🎉 Codebase successfully updated!"));
        else console.log(chalk.yellow.bold("\n⚠️ Executed with some errors. Please check the logs."));

        state.status = "idle";
        saveState(state);

      } else if (choice === 'r' || choice === 'revise') {
        console.log(chalk.yellow(`\n>> Reading your feedback and sending back to agent...`));
        const userEditedBlueprint = fs.readFileSync(state.current_blueprint, 'utf8');
        await draftBlueprint(state, userEditedBlueprint);

      } else {
        console.log(chalk.gray("\nTask aborted. State reset."));
        state.status = "idle";
        saveState(state);
      }
    }
  }
}

// 7. FATAL ERROR HANDLER
main().catch((error) => {
  console.error(chalk.bgRed.white.bold("\n🚨 FATAL ERROR: "), error);
  process.exit(1);
});