import { describe, it, expect } from 'vitest'
import { resolveRunLanguage } from '../../electron/languageDetect'

describe('resolveRunLanguage', () => {
    const cppWithIfstreamInput = `#include <iostream>
#include <fstream>
#include <string>
using namespace std;

struct Customer {
    int id;
    string name;
    int balance;
};

int main() {
    Customer customers[100];
    int count = 0;

    ifstream input("points.txt");
    if (!input) {
        cout << "Could not open points.txt" << endl;
        return 1;
    }

    while (count < 100 && input >> customers[count].id >> customers[count].name >> customers[count].balance) {
        count++;
    }

    return 0;
}`

    it('keeps .cpp files as cpp even when code contains ifstream input(...)', () => {
        expect(resolveRunLanguage('cpp', 'C:\\Users\\Rabail Ali\\Desktop\\Code\\Pro.cpp', cppWithIfstreamInput)).toBe('cpp')
        expect(resolveRunLanguage('python', 'C:\\Users\\Rabail Ali\\Desktop\\Code\\Pro.cpp', cppWithIfstreamInput)).toBe('cpp')
    })

    it('keeps unsaved C++ buffers as cpp when code contains ifstream input(...) or print(...)', () => {
        expect(resolveRunLanguage('cpp', undefined, cppWithIfstreamInput)).toBe('cpp')
        const cppWithPrint = `#include <iostream>
void print(int x) { std::cout << x; }
int main() { print(42); return 0; }`
        expect(resolveRunLanguage('cpp', undefined, cppWithPrint)).toBe('cpp')
    })

    it('treats explicit source and text extensions as authoritative', () => {
        expect(resolveRunLanguage('cpp', 'Main.java', 'int main() {}')).toBe('java')
        expect(resolveRunLanguage('cpp', 'program.c', 'int main() {}')).toBe('c')
        expect(resolveRunLanguage('cpp', 'script.py', 'x = 1')).toBe('python')
        expect(resolveRunLanguage('cpp', 'script.pyw', 'x = 1')).toBe('python')
        expect(resolveRunLanguage('cpp', 'notes.txt', 'print("hi")')).toBe('plaintext')
        expect(resolveRunLanguage('cpp', 'main.cc', 'input("hi")')).toBe('cpp')
    })

    it('still detects unsaved Python and Java buffers when no C++ markers are present', () => {
        expect(resolveRunLanguage('cpp', undefined, 'name = input("Name: ")\nprint("Hello", name)')).toBe('python')
        expect(resolveRunLanguage('cpp', undefined, 'def greet():\n    return 1')).toBe('python')
        expect(resolveRunLanguage('cpp', undefined, 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hi");\n    }\n}')).toBe('java')
    })
})
