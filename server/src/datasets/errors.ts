export class DatasetNotFoundError extends Error {
  constructor(message = 'Dataset not found.') {
    super(message);
    this.name = 'DatasetNotFoundError';
  }
}

export class DatasetValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatasetValidationError';
  }
}

export class DatasetConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatasetConflictError';
  }
}
