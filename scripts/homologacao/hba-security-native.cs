using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using Microsoft.Win32.SafeHandles;

namespace NvHub {
    public sealed class SecurityPrivilegeStatus {
        public bool Present { get; set; }
        public bool Enabled { get; set; }
    }
    // Um handle fixa o arquivo e impede substituicao/escrita de conteudo durante o reparo.
    // A unica escrita exposta usa DACL_SECURITY_INFORMATION (4); nunca owner/group/SACL.
    public sealed class LockedHba : IDisposable {
        [StructLayout(LayoutKind.Sequential)] struct Luid { public uint Low; public int High; }
        [StructLayout(LayoutKind.Sequential)] struct TokenPrivileges { public uint Count; public Luid Luid; public uint Attributes; }
        [StructLayout(LayoutKind.Sequential)] struct FileInfo {
            public uint Attributes, CreationLow, CreationHigh, AccessLow, AccessHigh, WriteLow, WriteHigh;
            public uint Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow;
        }
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern SafeFileHandle CreateFile(string path, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
        [DllImport("kernel32.dll", SetLastError=true)] static extern bool ReadFile(SafeFileHandle file, byte[] data, uint count, out uint read, IntPtr overlapped);
        [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetFilePointerEx(SafeFileHandle file, long distance, out long position, uint method);
        [DllImport("kernel32.dll", SetLastError=true)] static extern bool GetFileInformationByHandle(SafeFileHandle file, out FileInfo info);
        [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
        [DllImport("advapi32.dll", SetLastError=true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
        [DllImport("advapi32.dll", SetLastError=true)] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr data, uint length, out uint returned);
        [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern bool LookupPrivilegeValue(string system, string name, out Luid luid);
        [DllImport("advapi32.dll", SetLastError=true)] static extern bool AdjustTokenPrivileges(IntPtr token, bool disableAll, ref TokenPrivileges state, uint length, out TokenPrivileges previous, out uint returned);
        [DllImport("advapi32.dll", SetLastError=true)] static extern uint GetSecurityInfo(SafeFileHandle file, int type, uint sections, out IntPtr owner, out IntPtr group, out IntPtr dacl, out IntPtr sacl, out IntPtr descriptor);
        [DllImport("advapi32.dll")] static extern uint GetSecurityDescriptorLength(IntPtr descriptor);
        [DllImport("advapi32.dll", SetLastError=true)] static extern uint SetSecurityInfo(SafeFileHandle file, int type, uint sections, IntPtr owner, IntPtr group, IntPtr dacl, IntPtr sacl);
        SafeFileHandle handle;
        readonly bool writable, audit;
        public bool PrivilegePresentBeforeOpen { get; private set; }
        public bool PrivilegeEnabledBeforeOpen { get; private set; }
        public bool PrivilegeEnabledAtOpen { get; private set; }
        public bool PrivilegeEnabledAfterOpen { get; private set; }
        public bool PrivilegeEnabledAtLastDescriptorRead { get; private set; }
        public bool PrivilegeEnabledAtLastDaclWrite { get; private set; }
        public int DescriptorReadCount { get; private set; }
        public int DaclWriteCount { get; private set; }
        public static SecurityPrivilegeStatus GetSecurityPrivilegeStatus() {
            IntPtr token=IntPtr.Zero, buffer=IntPtr.Zero;
            try {
                if (!OpenProcessToken(GetCurrentProcess(),8,out token)) throw new Win32Exception(Marshal.GetLastWin32Error(),"TOKEN_QUERY_FAILED");
                Luid expected;
                if (!LookupPrivilegeValue(null,"SeSecurityPrivilege",out expected)) throw new Win32Exception(Marshal.GetLastWin32Error());
                uint length;
                GetTokenInformation(token,3,IntPtr.Zero,0,out length);
                if (length<4 || length>1048576) throw new InvalidOperationException("TOKEN_PRIVILEGE_BUFFER_INVALID");
                buffer=Marshal.AllocHGlobal((int)length);
                if (!GetTokenInformation(token,3,buffer,length,out length)) throw new Win32Exception(Marshal.GetLastWin32Error(),"TOKEN_PRIVILEGE_QUERY_FAILED");
                int count=Marshal.ReadInt32(buffer);
                if (count<0 || 4L+count*12L>length) throw new InvalidOperationException("TOKEN_PRIVILEGE_COUNT_INVALID");
                for (int i=0;i<count;i++) {
                    IntPtr record=IntPtr.Add(buffer,4+i*12);
                    uint low=unchecked((uint)Marshal.ReadInt32(record)); int high=Marshal.ReadInt32(record,4);
                    if (low==expected.Low && high==expected.High) return new SecurityPrivilegeStatus {Present=true,Enabled=(Marshal.ReadInt32(record,8)&2)!=0};
                }
                return new SecurityPrivilegeStatus {Present=false,Enabled=false};
            } finally { if (buffer!=IntPtr.Zero) Marshal.FreeHGlobal(buffer); if (token!=IntPtr.Zero) CloseHandle(token); }
        }
        public LockedHba(string path, bool writable, bool audit) {
            this.writable=writable; this.audit=audit;
            SecurityPrivilegeStatus initial=GetSecurityPrivilegeStatus();
            PrivilegePresentBeforeOpen=initial.Present; PrivilegeEnabledBeforeOpen=initial.Enabled;
            IntPtr token=IntPtr.Zero; TokenPrivileges previous=new TokenPrivileges(); bool changed=false;
            try {
                if (audit) {
                    if (!OpenProcessToken(GetCurrentProcess(), 0x28, out token)) throw new Win32Exception(Marshal.GetLastWin32Error(), "SACL_TOKEN_UNAVAILABLE");
                    Luid luid;
                    if (!LookupPrivilegeValue(null,"SeSecurityPrivilege",out luid)) throw new Win32Exception(Marshal.GetLastWin32Error());
                    TokenPrivileges requested=new TokenPrivileges {Count=1,Luid=luid,Attributes=2}; uint returned;
                    bool ok=AdjustTokenPrivileges(token,false,ref requested,(uint)Marshal.SizeOf(typeof(TokenPrivileges)),out previous,out returned);
                    int error=Marshal.GetLastWin32Error(); changed=ok && previous.Count>0;
                    if (!ok || error!=0) throw new Win32Exception(error,"SACL_PRIVILEGE_UNAVAILABLE");
                    PrivilegeEnabledAtOpen=GetSecurityPrivilegeStatus().Enabled;
                    if (!PrivilegeEnabledAtOpen) throw new InvalidOperationException("SACL_PRIVILEGE_NOT_ENABLED_AT_OPEN");
                }
                uint access=0x80020000U | (writable ? 0x40000U : 0U) | (audit ? 0x1000000U : 0U);
                handle=CreateFile(path,access,1,IntPtr.Zero,3,0x00200000,IntPtr.Zero);
                if (handle.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error(),"HBA_HANDLE_UNAVAILABLE");
                FileInfo info;
                if (!GetFileInformationByHandle(handle,out info)) throw new Win32Exception(Marshal.GetLastWin32Error());
                if ((info.Attributes & 0x410)!=0 || info.Links!=1 || info.SizeHigh!=0 || info.SizeLow>1048576) throw new IOException("HBA_REPARSE_DIRECTORY_LINK_OR_SIZE_FORBIDDEN");
            } catch { if (handle!=null) handle.Dispose(); throw; }
            finally {
                int restoreError=0;
                if (changed) {
                    TokenPrivileges ignored; uint returned;
                    bool restored=AdjustTokenPrivileges(token,false,ref previous,(uint)Marshal.SizeOf(typeof(TokenPrivileges)),out ignored,out returned);
                    restoreError=Marshal.GetLastWin32Error();
                    if (!restored && restoreError==0) restoreError=1;
                }
                if (token!=IntPtr.Zero) CloseHandle(token);
                if (restoreError!=0) { if (handle!=null) handle.Dispose(); throw new Win32Exception(restoreError,"SACL_PRIVILEGE_RESTORE_FAILED"); }
            }
            PrivilegeEnabledAfterOpen=GetSecurityPrivilegeStatus().Enabled;
            if (PrivilegeEnabledAfterOpen!=PrivilegeEnabledBeforeOpen) {handle.Dispose();throw new InvalidOperationException("SACL_PRIVILEGE_STATE_NOT_RESTORED");}
        }
        public byte[] Descriptor() {
            PrivilegeEnabledAtLastDescriptorRead=GetSecurityPrivilegeStatus().Enabled;
            IntPtr owner,group,dacl,sacl,descriptor;
            uint error=GetSecurityInfo(handle,1,audit ? 15U : 7U,out owner,out group,out dacl,out sacl,out descriptor);
            if (error!=0) throw new Win32Exception((int)error,"SECURITY_DESCRIPTOR_UNREADABLE");
            try { int length=checked((int)GetSecurityDescriptorLength(descriptor)); byte[] data=new byte[length]; Marshal.Copy(descriptor,data,0,length); DescriptorReadCount++; return data; }
            finally { LocalFree(descriptor); }
        }
        public byte[] Content() {
            long position;
            if (!SetFilePointerEx(handle,0,out position,0)) throw new Win32Exception(Marshal.GetLastWin32Error());
            using (MemoryStream data=new MemoryStream()) {
                byte[] buffer=new byte[8192]; uint read;
                do { if (!ReadFile(handle,buffer,(uint)buffer.Length,out read,IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error()); data.Write(buffer,0,(int)read); if (data.Length>1048576) throw new IOException("HBA_SIZE_FORBIDDEN"); } while (read>0);
                return data.ToArray();
            }
        }
        public void SetDacl(byte[] desiredDescriptor) {
            if (!writable || !audit) throw new InvalidOperationException("WRITE_REQUIRES_VERIFIED_SACL_HANDLE");
            RawSecurityDescriptor desired=new RawSecurityDescriptor(desiredDescriptor,0);
            if (desired.DiscretionaryAcl==null || desired.DiscretionaryAcl.Count==0) throw new InvalidOperationException("NULL_OR_EMPTY_DACL_FORBIDDEN");
            byte[] dacl=new byte[desired.DiscretionaryAcl.BinaryLength]; desired.DiscretionaryAcl.GetBinaryForm(dacl,0);
            IntPtr pointer=Marshal.AllocHGlobal(dacl.Length);
            try { Marshal.Copy(dacl,0,pointer,dacl.Length); PrivilegeEnabledAtLastDaclWrite=GetSecurityPrivilegeStatus().Enabled; uint error=SetSecurityInfo(handle,1,4,IntPtr.Zero,IntPtr.Zero,pointer,IntPtr.Zero); if (error!=0) throw new Win32Exception((int)error,"DACL_WRITE_FAILED"); DaclWriteCount++; }
            finally { Marshal.FreeHGlobal(pointer); }
        }
        public void Dispose() { if (handle!=null) handle.Dispose(); }
    }
}
