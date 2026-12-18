import { testReceiptOrder } from './receiptOrder';
import { FakeRemote } from './syncScene';

testReceiptOrder(() => new FakeRemote());
