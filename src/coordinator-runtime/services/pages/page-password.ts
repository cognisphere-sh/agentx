// A page's password: two random words a person can say, each three syllables of a consonant and a vowel, such as kabeto-mirasu.
import { randomInt } from "node:crypto";

// Letters that read and sound one way: 14 consonants and 5 vowels, 70 syllables, so 70^6, about 118 billion, passwords.
const consonants = "bdfgklmnprstvz";
const vowels = "aeiou";

const pick = (letters: string) => letters[randomInt(letters.length)];
const word = () => Array.from({ length: 3 }, () => pick(consonants) + pick(vowels)).join("");

/** A new password, as a person reads it and as it is kept: two lower-case words with a dash between. */
export function newPagePassword(): string {
	return `${word()}-${word()}`;
}
