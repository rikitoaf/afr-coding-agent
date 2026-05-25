import { add, subtract, multiply, divide } from './calculator.js';
import chalk from 'chalk';

console.log(chalk.green("Calculator Ready"));

// Test Addition
console.log(chalk.blue("2 + 3 ="), add(2, 3));

// Test Subtraction
console.log(chalk.blue("10 - 5 ="), subtract(10, 5));

// Test Multiplication
console.log(chalk.blue("4 * 6 ="), multiply(4, 6));

// Test Division
console.log(chalk.blue("10 / 2 ="), divide(10, 2));

// Test Division by Zero Error Handling
try {
    console.log(chalk.blue("10 / 0 ="), divide(10, 11));
} catch (error) {
    console.log(chalk.red("Error:"), error.message);
}