import { add, subtract, multiply, divide } from './calculator.js';

// Helper to create result lines in the DOM
function createResultLine(label, value, isError = false) {
  const div = document.createElement('div');
  div.className = isError ? 'error' : 'result';
  div.textContent = `${label} = ${value}`;
  return div;
}

const container = document.getElementById('app');

// Test Addition
container.appendChild(createResultLine("2 + 3", add(2, 3)));

// Test Subtraction
container.appendChild(createResultLine("10 - 5", subtract(10, 5)));

// Test Multiplication
container.appendChild(createResultLine("4 * 6", multiply(4, 6)));

// Test Division
container.appendChild(createResultLine("10 / 2", divide(10, 2)));

// Test Division by Zero Error Handling
try {
  const result = divide(10, 0);
  container.appendChild(createResultLine("10 / 0", result));
} catch (error) {
  container.appendChild(createResultLine("10 / 0", error.message, true));
}

// Add a success message header
const successMsg = document.createElement('h2');
successMsg.textContent = "Calculator Ready";
successMsg.style.color = "green";
container.insertBefore(successMsg, container.firstChild);