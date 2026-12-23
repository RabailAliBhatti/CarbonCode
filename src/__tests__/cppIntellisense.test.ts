import { describe, it, expect } from 'vitest'
import { extractCppVariables, getCppMemberSuggestions } from '../utils/cppIntellisense'

describe('C++ Variable & String Member IntelliSense', () => {
    it('extracts comma-separated string declarations and suggests std::string methods', () => {
        const code = `#include <iostream>
#include <string>
using namespace std;

int main() {
    string first, full;
    cout << "Enter first name: ";
    cin >> first;
    cin.ignore();
    getline(cin, full);
    return 0;
}`
        const vars = extractCppVariables(code)
        expect(vars).toEqual([
            { name: 'first', type: 'string' },
            { name: 'full', type: 'string' }
        ])

        const firstMembers = getCppMemberSuggestions('first', vars)
        expect(firstMembers.some((m) => m.name === 'length')).toBe(true)
        expect(firstMembers.some((m) => m.name === 'substr')).toBe(true)
        expect(firstMembers.some((m) => m.name === 'empty')).toBe(true)

        const cinMembers = getCppMemberSuggestions('cin', vars)
        expect(cinMembers.some((m) => m.name === 'ignore')).toBe(true)
        expect(cinMembers.some((m) => m.name === 'getline')).toBe(true)
    })

    it('extracts constructor/brace string declarations even right after #include lines', () => {
        const code = `#include <string>
std::string greeting("hello");
std::string title{"CarbonCode"};
int a = 1, b(2);`

        const vars = extractCppVariables(code)
        expect(vars).toEqual([
            { name: 'greeting', type: 'std::string' },
            { name: 'title', type: 'std::string' },
            { name: 'a', type: 'int' },
            { name: 'b', type: 'int' }
        ])

        const greetingMembers = getCppMemberSuggestions('greeting', vars)
        expect(greetingMembers.some((m) => m.name === 'find')).toBe(true)
    })

    it('extracts struct fields and suggests them for variables and array elements (customers[i].)', () => {
        const code = `#include <iostream>
#include <fstream>
#include <string>
#include <vector>
using namespace std;

struct Customer {
    int id;
    string name;
    int balance;
    void printSummary() {
        cout << id << " " << name << endl;
    }
};

int main() {
    Customer customers[100];
    vector<Customer> vipList;
    ifstream input("points.txt");
    return 0;
}`
        const vars = extractCppVariables(code)
        const arrayElemMembers = getCppMemberSuggestions('customers', vars, code, true)
        expect(arrayElemMembers.map((m) => m.name)).toEqual(
            expect.arrayContaining(['id', 'name', 'balance', 'printSummary'])
        )

        const vectorMembers = getCppMemberSuggestions('vipList', vars, code, false)
        expect(vectorMembers.some((m) => m.name === 'push_back')).toBe(true)
        expect(vectorMembers.some((m) => m.name === 'size')).toBe(true)

        const vectorElemMembers = getCppMemberSuggestions('vipList', vars, code, true)
        expect(vectorElemMembers.map((m) => m.name)).toEqual(
            expect.arrayContaining(['id', 'name', 'balance'])
        )

        const streamMembers = getCppMemberSuggestions('input', vars, code, false)
        expect(streamMembers.some((m) => m.name === 'is_open')).toBe(true)
        expect(streamMembers.some((m) => m.name === 'close')).toBe(true)
    })
})
