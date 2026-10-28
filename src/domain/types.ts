export type RunMode = 'inspect' | 'suggest' | 'select' | 'confirm' | 'auto';

export type ChoiceQuestionType = 'single_choice' | 'multiple_selection';

export interface ChoiceOption {
  id: string;
  text: string;
  disabled: boolean;
}

export interface ChoiceQuestion {
  kind: 'choice_question';
  questionType: ChoiceQuestionType;
  contentFingerprint: string;
  renderFingerprint: string;
  prompt: string;
  options: ChoiceOption[];
  hasImages: boolean;
}

export type PageState =
  | { kind: 'loading' }
  | { kind: 'session_expired'; message: string }
  | { kind: 'choice_question'; question: ChoiceQuestion }
  | { kind: 'unsupported_question'; detectedType: string; reason: string }
  | { kind: 'feedback'; result: 'correct' | 'incorrect' | 'unknown' }
  | { kind: 'completion' }
  | { kind: 'blocking_dialog'; description: string }
  | { kind: 'unexpected'; diagnosticCode: string };

export interface AnswerDecision {
  selectedOptionIds: string[];
  confidence: 'high' | 'medium' | 'low';
  needsReview: boolean;
}

export interface DecisionQuestion {
  questionType: ChoiceQuestionType;
  options: Array<Pick<ChoiceOption, 'id' | 'disabled'>>;
}

export interface ChoiceQuestionInput {
  questionType: ChoiceQuestionType;
  prompt: string;
  options: ChoiceOption[];
  hasImages: boolean;
}
