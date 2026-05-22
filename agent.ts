import { OpenAI } from 'openai';
import { Project } from 'ts-morph';
import * as fs from 'fs';
import * as path from 'path';
import inquirer from 'inquirer';
import yaml from 'yaml';

// 1. Connect to your local MTP llama.cpp server
const ai = new OpenAI({
    baseURL: 'http://localhost:8080/v1',
    apiKey: 'local-mtp', // llama.cpp doesn't require a real key
});

const TARGET_REPO = process.argv[2] || process.cwd();
const STATE_FILE = path.join(TARGET_REPO, '.agent_state.yml');

// 2. State Management Functions (3.B)
function loadState() {
    if (fs.existsSync(STATE_FILE)) {
        return yaml.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    }
    return { objective: "", status: "idle", discovered_files: [], completed_steps: [], plan: "" };
}

function saveState(state: any) {
    fs.writeFileSync(STATE_FILE, yaml.stringify(state));
}

// 3. Dynamic LSP / AST Graphing via ts-morph (2.B)
function extractFileSignatures(filePath: string): string {
    const project = new Project();
    project.addSourceFileAtPath(filePath);
    const sourceFile = project.getSourceFileOrThrow(filePath);

    let signatures = `--- SIGNATURES FOR ${filePath} ---\n`;

    // Extract functions without their internal logic
    sourceFile.getFunctions().forEach(f => {
        signatures += `Function: ${f.getName()} - Params: ${f.getParameters().map(p => p.getText()).join(', ')} - Returns: ${f.getReturnType().getText()}\n`;
    });

    // Extract class structures
    sourceFile.getClasses().forEach(c => {
        signatures += `Class: ${c.getName()}\n`;
        c.getMethods().forEach(m => {
            signatures += `  Method: ${m.getName()}(...) => ${m.getReturnType().getText()}\n`;
        });
    });

    return signatures;
}

// 4. Sequence 1: The Mapper (5)
async function runMapper(objective: string, state: any) {
    console.log(">> Mapping codebase dependencies...");

    const prompt = `You are a Codebase Mapper. 
    Objective: ${objective}
    State: ${yaml.stringify(state)}
    List the exact file paths we need to analyze to achieve this. Return ONLY a JSON array of strings.`;

    const response = await ai.chat.completions.create({
        model: 'unsloth/Qwen3.6-27B-MTP-GGUF',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.1, // Low temp for deterministic routing
    });

    try {
        const files = JSON.parse(response.choices[0].message.content || "[]");
        state.discovered_files = files.map((f: string) => ({ path: f, reason: "Mapped for editing" }));
        state.status = "planning";
        saveState(state);
    } catch (e) {
        console.error("Failed to parse Mapper output. Retrying...");
    }
}

// 5. Sequence 2: The Planner
async function runPlanner(state: any) {
    console.log(">> Drafting architecture plan...");

    // Build context using our TS-Morph AST extractor to save tokens
    let astContext = "";
    for (const file of state.discovered_files) {
        const fullPath = path.join(TARGET_REPO, file.path);
        if (fs.existsSync(fullPath)) {
            astContext += extractFileSignatures(fullPath) + "\n";
        }
    }

    const prompt = `You are an Architecture Planner.
    AST Context:\n${astContext}
    Objective: ${state.objective}
    Create a step-by-step technical plan to achieve the objective.`;

    const response = await ai.chat.completions.create({
        model: 'unsloth/Qwen3.6-27B-MTP-GGUF',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.3,
    });

    state.plan = response.choices[0].message.content;
    state.status = "coding";
    saveState(state);
}

// 6. Sequence 3: The Coder (Outputting SEARCH/REPLACE blocks)
async function runCoder(state: any, fileToEdit: string) {
    console.log(`>> Coding file: ${fileToEdit}`);

    const fullPath = path.join(TARGET_REPO, fileToEdit);
    const fileContent = fs.readFileSync(fullPath, 'utf8');

    const prompt = `You are an Expert Coder. 
    Plan: ${state.plan}
    File: ${fileToEdit}
    Content:\n${fileContent}\n
    Output your changes strictly using this format:
    <<<< SEARCH
    [exact code to replace]
    ====
    [new code]
    >>>> REPLACE`;

    const response = await ai.chat.completions.create({
        model: 'unsloth/Qwen3.6-27B-MTP-GGUF',
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.2, // Need high strictness for syntax formatting
    });

    return response.choices[0].message.content;
}

// Actual File Editing Logic
function applySearchReplace(filePath: string, llmOutput: string): boolean {
    const fullPath = path.join(TARGET_REPO, filePath);
    let fileContent = fs.readFileSync(fullPath, 'utf8');

    // Regex to capture the exact strings between the tags
    const blockRegex = /<<<< SEARCH\n([\s\S]*?)\n?====\n([\s\S]*?)\n?>>>> REPLACE/g;
    let match;
    let changesMade = false;

    while ((match = blockRegex.exec(llmOutput)) !== null) {
        const searchBlock = match[1];
        const replaceBlock = match[2];

        // Ensure the exact search block exists in the original file
        if (fileContent.includes(searchBlock)) {
            fileContent = fileContent.replace(searchBlock, replaceBlock);
            changesMade = true;
        } else {
            console.log(chalk.red(`\n[!] Search block not found in ${filePath}. The LLM hallucinated the original text.`));
            // In a production version, you would feed this error back to the LLM
        }
    }

    if (changesMade) {
        fs.writeFileSync(fullPath, fileContent, 'utf8');
        return true;
    }
    return false;
}

// 7. Execution Loop & User Approval (4.A)
async function main() {
    let state = loadState();

    if (state.status === "idle") {
        const answers = await inquirer.prompt([{ name: 'objective', message: 'What do you want to build?' }]);
        state.objective = answers.objective;
        state.status = "mapping";
        saveState(state);
    }

    if (state.status === "mapping") await runMapper(state.objective, state);
    if (state.status === "planning") await runPlanner(state);

    if (state.status === "coding") {

        // Inside main() -> if (state.status === "coding")
        if (approval.apply) {
            // REPLACE THE PLACEHOLDER WITH THIS:
            const success = applySearchReplace(file.path, changes);
            if (success) {
                console.log(chalk.green(`✔ Changes physically written to ${file.path}`));
                state.completed_steps.push(`Edited ${file.path}`);
            } else {
                console.log(chalk.red(`✖ Failed to apply changes to ${file.path}`));
            }
        } else {
            console.log("Changes rejected.");
        }
        for (const file of state.discovered_files) {
            const changes = await runCoder(state, file.path);
            console.log(`\nProposed Changes for ${file.path}:\n`, changes);

            // Ask user for approval
            const approval = await inquirer.prompt([
                { type: 'confirm', name: 'apply', message: 'Apply these changes?', default: false }
            ]);

            if (approval.apply) {
                // Here you parse the <<<< SEARCH ==== >>>> block and update the file
                console.log(`Changes applied to ${file.path}`);
                state.completed_steps.push(`Edited ${file.path}`);
            } else {
                console.log("Changes rejected.");
            }
        }
        state.status = "idle"; // Reset for next task
        saveState(state);
    }
}

main();