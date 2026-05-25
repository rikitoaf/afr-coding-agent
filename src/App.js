import React, { useState } from 'react';
import { add, subtract, multiply, divide } from './calculator';
import './App.css';

function App() {
  const [display, setDisplay] = useState('0');
  const [previousValue, setPreviousValue] = useState(null);
  const [operation, setOperation] = useState(null);
  const [waitingForNewInput, setWaitingForNewInput] = useState(false);

  const handleNumber = (num) => {
    if (waitingForNewInput) {
      setDisplay(num);
      setWaitingForNewInput(false);
    } else {
      setDisplay(display === '0' ? num : display + num);
    }
  };

  const handleDecimal = () => {
    if (waitingForNewInput) {
      setDisplay('0.');
      setWaitingForNewInput(false);
      return;
    }
    if (!display.includes('.')) {
      setDisplay(display + '.');
    }
  };

  const handleOperator = (nextOperator) => {
    const inputValue = parseFloat(display);

    if (previousValue === null) {
      setPreviousValue(inputValue);
    } else if (operation) {
      const result = calculate(previousValue, inputValue, operation);
      setDisplay(String(result));
      setPreviousValue(result);
    }

    setWaitingForNewInput(true);
    setOperation(nextOperator);
  };

  const calculate = (prev, curr, op) => {
    switch (op) {
      case '+':
        return add(prev, curr);
      case '-':
        return subtract(prev, curr);
      case '*':
        return multiply(prev, curr);
      case '/':
        return divide(prev, curr);
      default:
        return curr;
    }
  };

  const handleEquals = () => {
    if (operation === null || previousValue === null) return;

    const inputValue = parseFloat(display);
    let result;
    try {
      result = calculate(previousValue, inputValue, operation);
    } catch (error) {
      setDisplay('Error');
      setPreviousValue(null);
      setOperation(null);
      setWaitingForNewInput(true);
      return;
    }

    setDisplay(String(result));
    setPreviousValue(null);
    setOperation(null);
    setWaitingForNewInput(true);
  };

  const handleClear = () => {
    setDisplay('0');
    setPreviousValue(null);
    setOperation(null);
    setWaitingForNewInput(false);
  };

  const handleDelete = () => {
    if (waitingForNewInput) return;
    if (display.length === 1) {
      setDisplay('0');
    } else {
      setDisplay(display.slice(0, -1));
    }
  };

  return (
    <div className="calculator">
      <div className="display">{display}</div>
      <div className="buttons">
        <button className="clear" onClick={handleClear}>AC</button>
        <button onClick={handleDelete}>DEL</button>
        <button className="operator" onClick={() => handleOperator('/')}>/</button>
        <button className="operator" onClick={() => handleOperator('*')}>*</button>

        <button onClick={() => handleNumber('7')}>7</button>
        <button onClick={() => handleNumber('8')}>8</button>
        <button onClick={() => handleNumber('9')}>9</button>
        <button className="operator" onClick={() => handleOperator('-')}>-</button>

        <button onClick={() => handleNumber('4')}>4</button>
        <button onClick={() => handleNumber('5')}>5</button>
        <button onClick={() => handleNumber('6')}>6</button>
        <button className="operator" onClick={() => handleOperator('+')}>+</button>

        <button onClick={() => handleNumber('1')}>1</button>
        <button onClick={() => handleNumber('2')}>2</button>
        <button onClick={() => handleNumber('3')}>3</button>
        <button className="equals" onClick={handleEquals}>=</button>

        <button onClick={() => handleNumber('0')} style={{ gridColumn: 'span 2' }}>0</button>
        <button onClick={handleDecimal}>.</button>
      </div>
    </div>
  );
}

export default App;