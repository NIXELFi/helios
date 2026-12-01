using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using Com = System.Runtime.InteropServices.ComTypes;

namespace HeliosVault.Ui
{
    /// <summary>A press that becomes a drag, and one that does not.</summary>
    internal sealed class DragGesture
    {
        private Point? _from;

        /// <summary>`may`: what is under it can be dragged (not the scroll bar, not a folder).</summary>
        public void Down(Point at, int clicks, bool may) => _from = may && clicks == 1 ? at : (Point?)null;

        /// <summary>True once: it went further than Windows calls a click.</summary>
        public bool Move(Point at, bool pressed)
        {
            if (_from == null) return false;
            // Let go of elsewhere, so nobody told us.
            if (!pressed) { _from = null; return false; }
            var d = at - _from.Value;
            if (Math.Abs(d.X) <= SystemParameters.MinimumHorizontalDragDistance && Math.Abs(d.Y) <= SystemParameters.MinimumVerticalDragDistance) return false;
            _from = null;
            return true;
        }

        public void Up() => _from = null;
    }

    [ComImport, Guid("00000121-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    internal interface IOleDropSource
    {
        [PreserveSig] int QueryContinueDrag(int escape, int keys);
        [PreserveSig] int GiveFeedback(int effect);
    }

    /// <summary>When a drag goes on, ends and is called off.</summary>
    internal sealed class DropSource : IOleDropSource
    {
        /// <summary>Copy and link. Without move among them no target can have one: the vault's copy never leaves its folder.</summary>
        public const int Effects = 1 | 4;

        private const int Drop = 0x40100, Cancel = 0x40101, UseDefaultCursors = 0x40102;
        private const int LeftButton = 1, RightButton = 2;
        private readonly Func<bool> _over;

        public DropSource(Func<bool> over) { _over = over; }

        public int QueryContinueDrag(int escape, int keys)
        {
            try
            {
                if (_over() || escape != 0 || (keys & RightButton) != 0) return Cancel;
                return (keys & LeftButton) == 0 ? Drop : 0;
            }
            catch { return Cancel; }
        }

        public int GiveFeedback(int effect) => UseDefaultCursors;
    }

    /// <summary>
    /// The files, handed over the way Explorer does it: Windows's own data object for them,
    /// which has them in every form Explorer gives, and its picture of them under the pointer.
    /// </summary>
    internal static class DragOut
    {
        [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr ILCreateFromPathW(string path);
        [DllImport("shell32.dll")] private static extern void ILFree(IntPtr id);
        [DllImport("shell32.dll")] private static extern int SHCreateShellItemArrayFromIDLists(int n, IntPtr[] ids, out IShellItemArray array);
        [DllImport("shell32.dll")] private static extern int SHDoDragDrop(IntPtr hwnd, Com.IDataObject data, IOleDropSource source, int effects, out int effect);
        [DllImport("user32.dll")] private static extern short GetKeyState(int key);

        [ComImport, Guid("b63ea76d-1f85-456f-a19c-48159efa858b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IShellItemArray
        {
            [PreserveSig] int BindToHandler(IntPtr ctx, ref Guid handler, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out Com.IDataObject data);
        }

        private static Guid _dataObject = new Guid("b8c0bd9f-ed24-455c-83e6-d5390c4fe8c4"), _iid = typeof(Com.IDataObject).GUID;

        /// <summary>Null: one of them is not there.</summary>
        public static Com.IDataObject Data(IList<string> paths)
        {
            var ids = new List<IntPtr>();
            IShellItemArray array = null;
            try
            {
                foreach (var p in paths)
                {
                    var id = ILCreateFromPathW(p.Replace('/', '\\'));
                    if (id == IntPtr.Zero) return null;
                    ids.Add(id);
                }
                if (ids.Count == 0 || SHCreateShellItemArrayFromIDLists(ids.Count, ids.ToArray(), out array) != 0 || array == null) return null;
                return array.BindToHandler(IntPtr.Zero, ref _dataObject, ref _iid, out var data) == 0 ? data : null;
            }
            catch { return null; }
            finally
            {
                foreach (var id in ids) ILFree(id);
                if (array != null) Marshal.ReleaseComObject(array);
            }
        }

        /// <summary>Windows's drag, until it ends. True: let go of over something that took it.</summary>
        private static bool Run(FrameworkElement from, IList<string> paths, Func<bool> over)
        {
            if (!(PresentationSource.FromVisual(from) is HwndSource src)) return false;
            // Let go of meanwhile: it would be dropped at once on whatever is there.
            if (GetKeyState(1) >= 0) return false;
            var data = Data(paths);
            if (data == null) return false;
            try { return SHDoDragDrop(src.Handle, data, new DropSource(over), DropSource.Effects, out _) == 0x40100; }
            finally { Marshal.ReleaseComObject(data); }
        }

        private static readonly DependencyProperty Out = DependencyProperty.RegisterAttached("DragOut", typeof(object), typeof(DragOut));
        /// <summary>What can be dragged from it, if anything.</summary>
        public static object Of(FrameworkElement e) => e.GetValue(Out);

        /// <summary>`items`: what a press on this part of it would take along.</summary>
        public static void Attach(FrameworkElement e, PaneController c, Func<object, List<VaultItem>> items, Action<bool> ended = null)
        {
            e.SetValue(Out, items);
            var g = new DragGesture();
            object on = null;
            e.PreviewMouseLeftButtonDown += (s, a) => PaneView.Safe(() =>
            {
                on = a.OriginalSource;
                g.Down(a.GetPosition(e), a.ClickCount, items(on).Count > 0);
            });
            e.PreviewMouseMove += (s, a) => PaneView.Safe(() =>
            {
                if (!g.Move(a.GetPosition(e), a.LeftButton == MouseButtonState.Pressed)) return;
                a.Handled = true;
                var all = items(on);
                // The list and the button let go of the pointer: this is no click any more.
                if (Mouse.Captured != null) Mouse.Capture(null);
                ended?.Invoke(true);
                c.Drag(all, paths => Run(e, paths, () => c.DragOver));
            });
            e.PreviewMouseLeftButtonUp += (s, a) => PaneView.Safe(() =>
            {
                g.Up();
                ended?.Invoke(false);
            });
        }

        public static void Attach(FrameworkElement e, PaneController c, VaultItem i) => Attach(e, c, _ => new List<VaultItem> { i });
    }
}
