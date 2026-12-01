using System;
using System.Threading.Tasks;

namespace HeliosVault
{
    /// <summary>Whether SolidWorks has nothing to do, from what it says about that.</summary>
    internal sealed class IdleGate
    {
        private TaskCompletionSource<bool> _next = New();
        private bool _ever;
        private int _waits;

        public IdleGate(Func<DateTime> now = null) { _ = now; }

        private static TaskCompletionSource<bool> New() => new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

        /// <summary>SolidWorks has nothing to do. Very often: nothing is done here.</summary>
        public void Idled()
        {
            _ever = true;
            if (_waits == 0) return;
            _waits = 0;
            var was = _next;
            _next = New();
            was.TrySetResult(true);
        }

        public Task Next()
        {
            // One that never says so leaves nothing to go by. One that does, and does not now, is
            // at something, however long that takes: a large assembly loads for many minutes.
            if (!_ever) return Task.CompletedTask;
            _waits++;
            return _next.Task;
        }
    }
}
